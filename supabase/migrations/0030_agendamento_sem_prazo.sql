-- 0030: agendamento sem prazo máximo (decisão de 24/12/2026: fornecedor fixo
-- pode agendar para o ano inteiro). Os tetos de 90/120 dias viram uma trava
-- técnica de 5 anos contra data absurda; no uso normal, qualquer data futura
-- vale. Feriados, bloqueios, antecedência mínima e vagas continuam valendo.

create or replace function horarios_unidade(
  p_unidade uuid, p_dia date, p_tipo_carga_id uuid, p_operacao operacao_t,
  p_qtd_paletes int, p_ignorar uuid, p_min_inicio timestamptz)
returns table (inicio timestamptz, fim timestamptz, vagas int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_u   unidades;
  v_dur int;
begin
  if p_dia is null or p_dia < current_date - 1 or p_dia > current_date + 1825 then
    return;
  end if;
  if feriado_nacional(p_dia) is not null then
    return;
  end if;
  select * into v_u from unidades where id = p_unidade;
  select duracao_agendamento(t.id, p_qtd_paletes) into v_dur
    from tipos_carga t where t.id = p_tipo_carga_id and t.unidade_id = p_unidade and t.ativo;
  if v_u.id is null or v_dur is null then
    return;
  end if;
  return query
    with base as (
      -- a janela pode começar no próprio dia ou no dia anterior (turno da noite)
      select d.dia, j.hora_inicio, j.hora_fim, j.intervalo_slot_min
        from (values (p_dia), (p_dia - 1)) as d(dia)
        join janelas_unidade j on j.unidade_id = p_unidade and j.dia_semana = extract(dow from d.dia)
       where d.dia = p_dia or j.hora_fim < j.hora_inicio
    ),
    slots as (
      select distinct (s.ts at time zone v_u.fuso_horario) as ini
        from base b
        cross join lateral generate_series(
          b.dia + b.hora_inicio,
          b.dia + b.hora_fim
            + case when b.hora_fim < b.hora_inicio then interval '1 day' else interval '0' end
            - make_interval(mins => v_dur),
          make_interval(mins => b.intervalo_slot_min)) as s(ts)
       where s.ts::date = p_dia
    )
    select s.ini, s.ini + make_interval(mins => v_dur), v.vagas
      from slots s
      cross join lateral (
        select coalesce(vagas_no_periodo(p_unidade, p_operacao, s.ini, s.ini + make_interval(mins => v_dur), p_ignorar), 0) as vagas) v
     where s.ini >= p_min_inicio and v.vagas > 0
     order by s.ini;
end $$;
revoke execute on function horarios_unidade(uuid, date, uuid, operacao_t, int, uuid, timestamptz) from public, anon, authenticated;

create or replace function horarios_livres(
  p_slug text, p_dia date, p_tipo_carga_id uuid, p_operacao operacao_t, p_qtd_paletes int default null)
returns table (inicio timestamptz, fim timestamptz, vagas int)
language plpgsql stable security definer set search_path = public as $$
declare v_u unidades;
begin
  select * into v_u from unidades where slug_publico = p_slug;
  if not found or p_dia > current_date + 1825 then
    return;
  end if;
  return query
    select h.inicio, h.fim, h.vagas
      from horarios_unidade(v_u.id, p_dia, p_tipo_carga_id, p_operacao, p_qtd_paletes, null,
                            now() + make_interval(hours => v_u.antecedencia_min_h)) h;
end $$;

create or replace function horarios_remarcar(p_agendamento uuid, p_dia date, p_qtd_paletes int)
returns table (inicio timestamptz, fim timestamptz, vagas int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_ag agendamentos;
  v_u  unidades;
begin
  select * into v_ag from agendamentos where id = p_agendamento and fornecedor_id = meu_fornecedor();
  if not found then
    return;
  end if;
  select * into v_u from unidades where id = v_ag.unidade_id;
  if p_dia > current_date + 1825 then
    return;
  end if;
  return query
    select h.inicio, h.fim, h.vagas
      from horarios_unidade(v_u.id, p_dia, v_ag.tipo_carga_id, v_ag.operacao, p_qtd_paletes, v_ag.id,
                            now() + make_interval(hours => v_u.antecedencia_min_h)) h;
end $$;
revoke execute on function horarios_remarcar(uuid, date, int) from public, anon;
grant  execute on function horarios_remarcar(uuid, date, int) to authenticated;

create or replace function remarcar_agendamento_fornecedor(p_agendamento uuid, p_inicio timestamptz, p_qtd_paletes int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ag   agendamentos;
  v_u    unidades;
  v_forn fornecedores;
begin
  select * into v_ag from agendamentos
   where id = p_agendamento and fornecedor_id = meu_fornecedor() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.status::text not in ('solicitado', 'confirmado') then
    raise exception 'Este agendamento não pode mais ser remarcado.';
  end if;
  if v_ag.inicio <= now() then
    raise exception 'O horário já começou. Fale com o armazém.';
  end if;
  if p_qtd_paletes is null or p_qtd_paletes < 1 or p_qtd_paletes > 100 then
    raise exception 'Informe a quantidade de paletes (1 a 100).';
  end if;
  select * into v_u from unidades where id = v_ag.unidade_id;
  select * into v_forn from fornecedores where id = v_ag.fornecedor_id;
  if (p_inicio at time zone v_u.fuso_horario)::date > current_date + 1825 then
    raise exception 'Escolha uma data mais próxima.';
  end if;
  if v_ag.transportadora_id is not null
     and exists (select 1 from transportadoras t where t.id = v_ag.transportadora_id and t.bloqueada) then
    raise exception 'Transportadora bloqueada por faltas. Troque a transportadora ou fale com o armazém.';
  end if;

  perform trava_agenda_unidade(v_u.id);
  perform conferir_fornecedor_pode_agendar(v_forn, v_u, p_inicio, v_ag.id);
  if not exists (
       select 1 from horarios_unidade(v_u.id, (p_inicio at time zone v_u.fuso_horario)::date,
                                      v_ag.tipo_carga_id, v_ag.operacao, p_qtd_paletes, v_ag.id,
                                      now() + make_interval(hours => v_u.antecedencia_min_h)) h
        where h.inicio = p_inicio) then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos
     set inicio = p_inicio,
         qtd_paletes = p_qtd_paletes,
         status = case when v_u.aprovacao_automatica then status else 'solicitado'::status_agendamento_t end
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
end $$;
revoke execute on function remarcar_agendamento_fornecedor(uuid, timestamptz, int) from public, anon;
grant  execute on function remarcar_agendamento_fornecedor(uuid, timestamptz, int) to authenticated;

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
      if v_dia > current_date + 1825 then
        raise exception 'Data muito distante.';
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
      from generate_series(greatest(p_de, current_date), least(p_ate, current_date + 1825), interval '1 day') d;
end $$;
revoke execute on function dias_para_copiar(uuid, date, date) from public, anon;
grant  execute on function dias_para_copiar(uuid, date, date) to authenticated;
