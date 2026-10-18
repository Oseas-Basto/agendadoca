-- 0017: indicadores e cópia de agendamento para vários dias
--  * indicadores(de, ate): pontualidade, não comparecimento, tempos de espera e de doca, estadia,
--    ocupação por hora, ranking de fornecedores e ocorrências (respeita o que cada papel enxerga)
--  * copiar_agendamento(id, dias[]): repete um agendamento (mesmo horário) nos dias escolhidos
--
-- Rode no SQL Editor do Supabase, em ordem (depois da anterior), uma vez.

begin;

-- ---------------------------------------------------------------------
-- 1. Indicadores (security invoker: a segurança por linha decide o que entra na conta)
-- ---------------------------------------------------------------------
create or replace function indicadores(p_de date, p_ate date)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_fuso   text;
  v_lim    int;
  v_ini    timestamptz;
  v_fim    timestamptz;
  v_tol    interval := interval '15 minutes';   -- tolerância de pontualidade
  v_res    jsonb;
begin
  if not sou('{admin,planejador,operador}') then
    raise exception 'Sem permissão.';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de or p_ate - p_de > 400 then
    raise exception 'Período inválido (até 400 dias).';
  end if;
  select fuso_horario, limite_espera_min into v_fuso, v_lim
    from unidades where empresa_id = minha_empresa() order by criado_em limit 1;
  v_fuso := coalesce(v_fuso, 'America/Sao_Paulo');
  v_lim  := coalesce(v_lim, 300);
  v_ini := (p_de::timestamp) at time zone v_fuso;
  v_fim := ((p_ate + 1)::timestamp) at time zone v_fuso;

  with ag as (
    select a.*,
           (a.chegou_em is not null) as atendido,
           extract(epoch from (a.em_doca_em - a.chegou_em)) / 60 as espera_min,
           extract(epoch from (coalesce(a.liberado_em, a.saiu_em) - a.em_doca_em)) / 60 as doca_min,
           extract(epoch from (a.saiu_em - a.chegou_em)) / 60 as permanencia_min
      from agendamentos a
     where a.inicio >= v_ini and a.inicio < v_fim
       and a.status::text not in ('recusado')
  ),
  resumo as (
    select
      count(*) filter (where status::text <> 'cancelado')                                as total,
      count(*) filter (where status::text = 'cancelado')                                 as cancelados,
      count(*) filter (where status::text = 'no_show')                                   as no_show,
      count(*) filter (where atendido)                                                   as atendidos,
      count(*) filter (where atendido and chegou_em <= inicio + v_tol)                   as no_horario,
      count(*) filter (where atendido and chegou_em >  inicio + v_tol)                   as atrasados,
      count(*) filter (where status::text = 'concluido')                                 as concluidos,
      count(*) filter (where atendido and origem::text = 'link')                         as pelo_link,
      count(*) filter (where prioritaria and status::text <> 'cancelado')                as prioritarios,
      round(avg(espera_min) filter (where espera_min >= 0))                              as espera_media,
      round(avg(doca_min) filter (where doca_min >= 0))                                  as doca_media,
      round(avg(permanencia_min) filter (where permanencia_min >= 0))                    as permanencia_media,
      round(percentile_cont(0.9) within group (order by permanencia_min)
              filter (where permanencia_min >= 0))                                       as permanencia_p90,
      count(*) filter (where atendido and (
               coalesce(saiu_em, now()) - chegou_em > make_interval(mins => v_lim)))     as estadia_excedida,
      coalesce(sum(qtd_paletes) filter (where atendido), 0)                              as paletes
    from ag
  ),
  por_dia as (
    select jsonb_agg(jsonb_build_object('dia', d.dia, 'total', d.total, 'atendidos', d.atendidos, 'no_show', d.no_show)
                     order by d.dia) as v
      from (select (inicio at time zone v_fuso)::date as dia,
                   count(*) filter (where status::text <> 'cancelado') as total,
                   count(*) filter (where atendido) as atendidos,
                   count(*) filter (where status::text = 'no_show') as no_show
              from ag group by 1) d
  ),
  por_hora as (
    select jsonb_agg(jsonb_build_object('hora', h.hora, 'agendados', h.agendados, 'chegadas', h.chegadas)
                     order by h.hora) as v
      from (select hh as hora,
                   (select count(*) from ag where status::text <> 'cancelado'
                       and extract(hour from inicio at time zone v_fuso) = hh) as agendados,
                   (select count(*) from ag where atendido
                       and extract(hour from chegou_em at time zone v_fuso) = hh) as chegadas
              from generate_series(0, 23) hh) h
     where h.agendados > 0 or h.chegadas > 0
  ),
  fornecedores_r as (
    select jsonb_agg(jsonb_build_object(
             'fornecedor', f.fornecedor, 'total', f.total, 'no_show', f.no_show, 'atrasados', f.atrasados,
             'atendidos', f.atendidos, 'permanencia_media', f.permanencia_media, 'ocorrencias', f.ocorrencias)
             order by f.total desc, f.fornecedor) as v
      from (select coalesce(ag.fornecedor, '(sem fornecedor)') as fornecedor,
                   count(*) filter (where status::text <> 'cancelado') as total,
                   count(*) filter (where status::text = 'no_show') as no_show,
                   count(*) filter (where atendido and chegou_em > inicio + v_tol) as atrasados,
                   count(*) filter (where atendido) as atendidos,
                   round(avg(permanencia_min) filter (where permanencia_min >= 0)) as permanencia_media,
                   (select count(*) from ocorrencias o
                     where o.fornecedor_id = ag.fornecedor_id
                       and o.status <> 'cancelada'
                       and o.criado_em >= v_ini and o.criado_em < v_fim) as ocorrencias
              from ag group by ag.fornecedor_id, 1
              order by 2 desc
              limit 30) f
  ),
  ocorr as (
    select jsonb_build_object(
             'total', (select count(*) from ocorrencias o
                        where o.status not in ('cancelada') and o.criado_em >= v_ini and o.criado_em < v_fim),
             'por_tipo', coalesce((
               select jsonb_agg(jsonb_build_object('tipo', t.tipo, 'quantidade', t.n) order by t.n desc)
                 from (select i.tipo, count(*) as n
                         from ocorrencia_itens i join ocorrencias o on o.id = i.ocorrencia_id
                        where o.status not in ('cancelada') and o.criado_em >= v_ini and o.criado_em < v_fim
                        group by i.tipo) t), '[]'::jsonb)) as v
  ),
  entradas_r as (
    select jsonb_build_object(
             'total', count(*),
             'veiculos', count(*) filter (where tipo = 'veiculo_sem_agendamento'),
             'entregas', count(*) filter (where tipo = 'outra_entrega'),
             'visitantes', count(*) filter (where tipo = 'visitante')) as v
      from entradas e
     where e.entrada_em >= v_ini and e.entrada_em < v_fim
  )
  select jsonb_build_object(
           'de', p_de, 'ate', p_ate, 'limite_espera_min', v_lim, 'tolerancia_min', 15,
           'resumo', to_jsonb(r.*),
           'por_dia', coalesce(pd.v, '[]'::jsonb),
           'por_hora', coalesce(ph.v, '[]'::jsonb),
           'fornecedores', coalesce(fr.v, '[]'::jsonb),
           'ocorrencias', oc.v,
           'entradas', er.v)
    into v_res
    from resumo r, por_dia pd, por_hora ph, fornecedores_r fr, ocorr oc, entradas_r er;

  return v_res;
end $$;
revoke execute on function indicadores(date, date) from public, anon;
grant  execute on function indicadores(date, date) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Copiar um agendamento para vários dias (mesmo horário, já confirmado)
-- ---------------------------------------------------------------------
create or replace function copiar_agendamento(p_agendamento uuid, p_dias date[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_u      unidades;
  v_hora   time;
  v_dia    date;
  v_inicio timestamptz;
  v_codigo text;
  v_res    jsonb := '[]'::jsonb;
begin
  if not sou('{admin,planejador}') then
    raise exception 'Sem permissão: quem agenda pelo painel é o administrador ou o planejador.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa();
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if sou('{planejador}') and not coalesce(planejador_pode(v_ag), false) then
    raise exception 'Você só copia agendamentos dos seus fornecedores.';
  end if;
  if v_ag.fornecedor_id is null then
    raise exception 'Este agendamento não tem fornecedor.';
  end if;
  if not exists (select 1 from fornecedores f where f.id = v_ag.fornecedor_id and f.ativo) then
    raise exception 'O fornecedor está desativado.';
  end if;
  if p_dias is null or cardinality(p_dias) = 0 then
    raise exception 'Escolha pelo menos um dia.';
  end if;
  if cardinality(p_dias) > 62 then
    raise exception 'Escolha no máximo 62 dias de uma vez.';
  end if;

  select * into v_u from unidades where id = v_ag.unidade_id;
  v_hora := (v_ag.inicio at time zone v_u.fuso_horario)::time;
  perform trava_agenda_unidade(v_u.id);

  foreach v_dia in array (select array_agg(distinct d order by d) from unnest(p_dias) d) loop
    v_inicio := (v_dia + v_hora) at time zone v_u.fuso_horario;
    begin
      if v_dia > current_date + 120 then
        raise exception 'Data muito distante (máximo 120 dias).';
      end if;
      if not exists (select 1 from horarios_unidade(v_u.id, v_dia, v_ag.tipo_carga_id, v_ag.operacao,
                                                    v_ag.qtd_paletes, null, now()) h
                      where h.inicio = v_inicio) then
        raise exception 'Horário ocupado, já passou ou fora do horário de funcionamento.';
      end if;
      insert into agendamentos (
        empresa_id, unidade_id, fornecedor_id, tipo_carga_id, operacao, inicio, status,
        fornecedor, qtd_paletes, observacao, origem, criado_por, prioritaria)
      values (
        v_ag.empresa_id, v_ag.unidade_id, v_ag.fornecedor_id, v_ag.tipo_carga_id, v_ag.operacao, v_inicio,
        'confirmado', v_ag.fornecedor, v_ag.qtd_paletes, v_ag.observacao, 'painel', auth.uid(), v_ag.prioritaria)
      returning codigo into v_codigo;
      v_res := v_res || jsonb_build_object('dia', v_dia, 'codigo', v_codigo);
    exception when others then
      v_res := v_res || jsonb_build_object('dia', v_dia, 'erro', sqlerrm);
    end;
  end loop;
  return v_res;
end $$;
revoke execute on function copiar_agendamento(uuid, date[]) from public, anon;
grant  execute on function copiar_agendamento(uuid, date[]) to authenticated;

-- Dias livres para copiar (o calendário marca os dias em que o horário cabe)
create or replace function dias_para_copiar(p_agendamento uuid, p_de date, p_ate date)
returns table (dia date, livre boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  v_ag   agendamentos;
  v_u    unidades;
  v_hora time;
begin
  if not sou('{admin,planejador}') then
    raise exception 'Sem permissão.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa();
  if not found or (sou('{planejador}') and not coalesce(planejador_pode(v_ag), false)) then
    return;
  end if;
  if p_ate < p_de or p_ate - p_de > 62 then
    return;
  end if;
  select * into v_u from unidades where id = v_ag.unidade_id;
  v_hora := (v_ag.inicio at time zone v_u.fuso_horario)::time;
  return query
    select d::date,
           exists (select 1 from horarios_unidade(v_u.id, d::date, v_ag.tipo_carga_id, v_ag.operacao,
                                                  v_ag.qtd_paletes, null, now()) h
                    where h.inicio = (d::date + v_hora) at time zone v_u.fuso_horario)
      from generate_series(greatest(p_de, current_date), least(p_ate, current_date + 120), interval '1 day') d;
end $$;
revoke execute on function dias_para_copiar(uuid, date, date) from public, anon;
grant  execute on function dias_para_copiar(uuid, date, date) to authenticated;

commit;
