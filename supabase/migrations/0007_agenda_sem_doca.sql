-- =====================================================================
-- AgendaDoca · 0007 · Agendamento por dia e hora
--
-- A reserva deixa de prender uma doca. Agora:
--   • Capacidade por unidade: quantos caminhões ao mesmo tempo (descarga e
--     carga). Vazio = automático (nº de docas ativas que atendem a operação).
--     Uma trava por unidade impede dois pedidos simultâneos na última vaga.
--   • Horário por unidade e dia da semana (o admin define início, fim e intervalo).
--   • Duração = tempo base do tipo de carga + minutos por palete
--     (arredondada para cima em múltiplos de 5 min).
--   • A doca é escolhida pelo operador ao chamar o caminhão (chegou -> em_doca);
--     o banco confere se está ativa, livre, sem bloqueio e se atende a operação.
--   • A portaria registra chegada, saída e não comparecimento (não chama doca).
--
-- Rode depois do 0006. Pode rodar mais de uma vez.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. Configurações novas
-- ---------------------------------------------------------------------
alter table unidades add column if not exists capacidade_descarga int
  check (capacidade_descarga is null or capacidade_descarga between 0 and 200);
alter table unidades add column if not exists capacidade_carga int
  check (capacidade_carga is null or capacidade_carga between 0 and 200);
comment on column unidades.capacidade_descarga is
  'Descargas ao mesmo tempo. null = automático (nº de docas ativas que recebem). Nunca passa do nº de docas.';
comment on column unidades.capacidade_carga is
  'Carregamentos ao mesmo tempo. null = automático (nº de docas ativas que expedem). Nunca passa do nº de docas.';

alter table tipos_carga add column if not exists minutos_por_palete numeric(4,1) not null default 0
  check (minutos_por_palete between 0 and 60);
comment on column tipos_carga.duracao_min is
  'Tempo base (min). Duração = base + minutos_por_palete × paletes, arredondada para cima em 5 min.';

create table if not exists janelas_unidade (
  id                  uuid primary key default gen_random_uuid(),
  empresa_id          uuid not null references empresas (id) on delete cascade,
  unidade_id          uuid not null references unidades (id) on delete cascade,
  dia_semana          smallint not null check (dia_semana between 0 and 6),  -- 0 = domingo
  hora_inicio         time not null,
  hora_fim            time not null,
  intervalo_slot_min  int  not null default 30 check (intervalo_slot_min between 5 and 240),
  check (hora_fim > hora_inicio),
  unique (unidade_id, dia_semana)
);

alter table janelas_unidade enable row level security;
drop policy if exists equipe_le on janelas_unidade;
create policy equipe_le on janelas_unidade
  for select to authenticated using (empresa_id = minha_empresa());
drop policy if exists equipe_altera on janelas_unidade;
create policy equipe_altera on janelas_unidade
  for all to authenticated
  using (empresa_id = minha_empresa() and tenho_papel('{admin}'))
  with check (empresa_id = minha_empresa() and tenho_papel('{admin}'));
grant select, insert, update, delete on janelas_unidade to authenticated;

-- ---------------------------------------------------------------------
-- 1b. Tudo que aponta para uma unidade precisa ser da MESMA empresa da unidade
--     (impede que um admin de outra empresa grave docas, bloqueios, tipos,
--      horários ou agendamentos na unidade de outra empresa)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  if not exists (select 1 from pg_constraint where conname = 'unidades_id_empresa_key') then
    alter table unidades add constraint unidades_id_empresa_key unique (id, empresa_id);
  end if;
  foreach t in array array['docas', 'bloqueios', 'tipos_carga', 'janelas_unidade', 'agendamentos']
  loop
    if not exists (select 1 from pg_constraint where conname = t || '_unidade_mesma_empresa') then
      execute format(
        'alter table %I add constraint %I foreign key (unidade_id, empresa_id)
           references unidades (id, empresa_id) on delete cascade', t, t || '_unidade_mesma_empresa');
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2. Horários por doca -> por unidade (só unidades que ainda não têm o novo)
-- ---------------------------------------------------------------------
-- Só na primeira vez (depois a tabela antiga fica marcada como OBSOLETA e nada é reimportado)
insert into janelas_unidade (empresa_id, unidade_id, dia_semana, hora_inicio, hora_fim, intervalo_slot_min)
select d.empresa_id, d.unidade_id, j.dia_semana,
       min(j.hora_inicio), max(j.hora_fim),
       mode() within group (order by j.intervalo_slot_min)
  from janelas_funcionamento j
  join docas d on d.id = j.doca_id and d.ativa
 where coalesce(obj_description('janelas_funcionamento'::regclass, 'pg_class'), '') not like 'OBSOLETA%'
   and not exists (select 1 from janelas_unidade x where x.unidade_id = d.unidade_id)
 group by d.empresa_id, d.unidade_id, j.dia_semana
on conflict (unidade_id, dia_semana) do nothing;

comment on table janelas_funcionamento is 'OBSOLETA desde 0007 (use janelas_unidade).';

-- ---------------------------------------------------------------------
-- 3. Agendamento sem doca na reserva
-- ---------------------------------------------------------------------
alter table agendamentos drop constraint if exists agendamentos_sem_choque;
alter table agendamentos alter column doca_id drop not null;

-- A reserva não segura doca: limpa a doca de quem ainda não foi chamado
update agendamentos set doca_id = null
 where doca_id is not null and status in ('solicitado', 'confirmado', 'chegou');

-- Uma doca, um caminhão por vez (também resolve dois operadores chamando ao mesmo tempo)
do $$
declare v text;
begin
  select string_agg(a.codigo || ' (' || d.nome || ')', ', ' order by d.nome) into v
    from agendamentos a join docas d on d.id = a.doca_id
   where a.status = 'em_doca'
     and a.doca_id in (select doca_id from agendamentos where status = 'em_doca'
                        group by doca_id having count(*) > 1);
  if v is not null then
    raise exception 'Antes de rodar o 0007, registre a saída dos caminhões repetidos na mesma doca: %', v;
  end if;
end $$;
create unique index if not exists agendamentos_doca_ocupada
  on agendamentos (doca_id) where status = 'em_doca';

create index if not exists agendamentos_unidade_periodo_ativo_idx
  on agendamentos using gist (unidade_id, periodo)
  where status in ('solicitado', 'confirmado', 'chegou', 'em_doca');

-- ---------------------------------------------------------------------
-- 4. Funções de apoio
-- ---------------------------------------------------------------------
create or replace function doca_atende(p_doca operacao_doca_t, p_op operacao_t)
returns boolean language sql immutable as $$
  select p_doca = 'ambas'
      or (p_op = 'descarga' and p_doca = 'recebimento')
      or (p_op = 'carga'    and p_doca = 'expedicao')
$$;

-- Duração em minutos = base + minutos/palete × paletes, para cima em múltiplos de 5 (5 a 720)
create or replace function duracao_agendamento(p_tipo_carga_id uuid, p_qtd_paletes int)
returns int language sql stable security definer set search_path = public as $$
  select least(720, greatest(5,
           (ceil((t.duracao_min + t.minutos_por_palete * greatest(coalesce(p_qtd_paletes, 0), 0)) / 5.0) * 5)::int))
    from tipos_carga t
   where t.id = p_tipo_carga_id
$$;

-- Serializa quem grava na agenda da mesma unidade (solta no fim da transação).
-- Depende de READ COMMITTED (padrão do Supabase): depois de pegar a trava,
-- a próxima consulta já enxerga o que o outro gravou.
create or replace function trava_agenda_unidade(p_unidade uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('agendadoca:agenda:' || p_unidade::text, 0));
end $$;

-- Vagas livres no PIOR momento de [p_inicio, p_fim) para a operação. <= 0 = lotado.
-- A ocupação só sobe no início do candidato e nos inícios de agendamentos/bloqueios
-- dentro do intervalo, então basta medir nesses pontos.
create or replace function vagas_no_periodo(
  p_unidade  uuid,
  p_operacao operacao_t,
  p_inicio   timestamptz,
  p_fim      timestamptz,
  p_ignorar  uuid default null
)
returns int language sql stable security definer set search_path = public as $$
  with u as (
    select case p_operacao when 'descarga' then capacidade_descarga else capacidade_carga end as limite
      from unidades where id = p_unidade
  ),
  -- Quem já está no pátio ou na doca e passou do horário previsto continua ocupando a vaga:
  -- conta como ocupado até pelo menos 30 min a partir de agora (ou até sair)
  ativos as (
    select x.operacao, x.inicio, x.periodo
      from (
        select a.operacao, a.inicio,
               case when a.status in ('chegou', 'em_doca')
                    then tstzrange(a.inicio, greatest(a.fim, now() + interval '30 minutes'), '[)')
                    else a.periodo end as periodo
          from agendamentos a
         where a.unidade_id = p_unidade
           and a.status in ('solicitado', 'confirmado', 'chegou', 'em_doca')
           and a.id is distinct from p_ignorar
           and (a.periodo && tstzrange(p_inicio, p_fim, '[)')
                or (a.status in ('chegou', 'em_doca') and a.fim < p_fim))
      ) x
     where x.periodo && tstzrange(p_inicio, p_fim, '[)')
  ),
  bloq as (
    select b.doca_id, b.inicio, tstzrange(b.inicio, b.fim, '[)') as r
      from bloqueios b
     where b.unidade_id = p_unidade
       and tstzrange(b.inicio, b.fim, '[)') && tstzrange(p_inicio, p_fim, '[)')
  ),
  pontos as (
    select p_inicio as t
    union select inicio from ativos where inicio > p_inicio
    union select inicio from bloq   where inicio > p_inicio
  ),
  calc as (
    select p.t,
      (select count(*) from docas d
        where d.unidade_id = p_unidade and d.ativa
          and not exists (select 1 from bloq b where (b.doca_id is null or b.doca_id = d.id) and b.r @> p.t)
      )::int as docas_total,
      (select count(*) from docas d
        where d.unidade_id = p_unidade and d.ativa and doca_atende(d.operacao, p_operacao)
          and not exists (select 1 from bloq b where (b.doca_id is null or b.doca_id = d.id) and b.r @> p.t)
      )::int as docas_op,
      (select count(*) from ativos a where a.periodo @> p.t)::int                             as ocup_total,
      (select count(*) from ativos a where a.periodo @> p.t and a.operacao = p_operacao)::int as ocup_op
    from pontos p
  )
  select min(least(least(coalesce(u.limite, c.docas_op), c.docas_op) - c.ocup_op,
                   c.docas_total - c.ocup_total))::int
    from calc c cross join u
$$;

-- ---------------------------------------------------------------------
-- 5. Triggers de agendamentos
-- (ordem dos BEFORE = alfabética: calcula_fim, permissao, regra_capacidade, regra_doca, valida_status)
-- ---------------------------------------------------------------------

-- Duração congelada: só recalcula se mudar início, tipo de carga ou paletes
create or replace function trg_agendamento_calcula_fim()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_dur int;
begin
  if tg_op = 'INSERT' or new.fim is null
     or new.inicio        is distinct from old.inicio
     or new.tipo_carga_id is distinct from old.tipo_carga_id
     or new.qtd_paletes   is distinct from old.qtd_paletes then
    v_dur := duracao_agendamento(new.tipo_carga_id, new.qtd_paletes);
    if v_dur is null then
      raise exception 'Tipo de carga inválido';
    end if;
    new.fim := new.inicio + make_interval(mins => v_dur);
  end if;
  return new;
end $$;

-- Capacidade: vale para portal, painel e API
create or replace function trg_agendamento_capacidade()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status not in ('solicitado', 'confirmado', 'chegou', 'em_doca') then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.status in ('solicitado', 'confirmado', 'chegou', 'em_doca')
     and new.inicio = old.inicio and new.fim = old.fim
     and new.operacao = old.operacao and new.unidade_id = old.unidade_id then
    return new;   -- não muda ocupação (aprovar, registrar chegada, chamar para doca...)
  end if;

  perform trava_agenda_unidade(new.unidade_id);
  if coalesce(vagas_no_periodo(new.unidade_id, new.operacao, new.inicio, new.fim, new.id), 0) <= 0 then
    raise exception using errcode = 'AD001', message = 'Esse horário está lotado. Escolha outro.';
  end if;
  return new;
end $$;

drop trigger if exists agendamento_regra_capacidade on agendamentos;
create trigger agendamento_regra_capacidade
  before insert or update on agendamentos
  for each row execute function trg_agendamento_capacidade();

-- Doca: só ao chamar (em_doca) ou ao trocar durante em_doca
create or replace function trg_agendamento_doca()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_doca  docas;
  v_ocup  agendamentos;
  v_bloq  bloqueios;
begin
  if tg_op = 'UPDATE' and old.doca_id is not null and new.doca_id is null and old.status = 'em_doca' then
    raise exception using errcode = 'AD002', message = 'A doca do caminhão não pode ser apagada.';
  end if;
  if new.doca_id is null then
    if new.status = 'em_doca' then
      raise exception using errcode = 'AD002', message = 'Escolha a doca para chamar o caminhão.';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.doca_id is not distinct from old.doca_id
     and new.status is not distinct from old.status then
    return new;
  end if;

  if new.status <> 'em_doca' then
    if tg_op = 'INSERT' or new.doca_id is distinct from old.doca_id then
      raise exception using errcode = 'AD002',
        message = 'A doca é escolhida pelo operador na hora de chamar o caminhão.';
    end if;
    return new;   -- ex.: em_doca -> concluido mantém a doca no histórico
  end if;

  select * into v_doca from docas where id = new.doca_id;
  if not found or v_doca.unidade_id <> new.unidade_id then
    raise exception using errcode = 'AD002', message = 'Doca inválida para esta unidade.';
  end if;
  if not v_doca.ativa then
    raise exception using errcode = 'AD002', message = format('A %s está desativada.', v_doca.nome);
  end if;
  if not doca_atende(v_doca.operacao, new.operacao) then
    raise exception using errcode = 'AD002',
      message = format('A %s não atende %s.', v_doca.nome,
                       case new.operacao when 'descarga' then 'descarga' else 'carregamento' end);
  end if;

  select * into v_bloq from bloqueios b
   where b.unidade_id = new.unidade_id and (b.doca_id is null or b.doca_id = v_doca.id)
     and now() >= b.inicio and now() < b.fim
   limit 1;
  if found then
    raise exception using errcode = 'AD002',
      message = format('A %s está bloqueada agora%s.', v_doca.nome, coalesce(' (' || v_bloq.motivo || ')', ''));
  end if;

  select * into v_ocup from agendamentos
   where doca_id = new.doca_id and status = 'em_doca' and id <> new.id
   limit 1;
  if found then
    raise exception using errcode = 'AD002',
      message = format('A %s está ocupada pelo caminhão %s (%s).', v_doca.nome, coalesce(v_ocup.placa, '—'), v_ocup.codigo);
  end if;
  return new;
end $$;

drop trigger if exists agendamento_regra_doca on agendamentos;
create trigger agendamento_regra_doca
  before insert or update on agendamentos
  for each row execute function trg_agendamento_doca();

-- Portaria: chegada, não comparecimento e saída. Chamar para doca = admin/operador.
create or replace function trg_agendamento_permissao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_papel papel_t := meu_papel();
begin
  if v_papel is null then
    return new;
  end if;

  if new.empresa_id is distinct from old.empresa_id or new.unidade_id is distinct from old.unidade_id
     or new.codigo is distinct from old.codigo or new.fornecedor_id is distinct from old.fornecedor_id then
    raise exception 'Sem permissão: não é possível mudar empresa, unidade, código ou fornecedor do agendamento.';
  end if;

  if v_papel = 'portaria' then
    if new.status is not distinct from old.status
       or not (   (old.status = 'confirmado' and new.status in ('chegou', 'no_show'))
               or (old.status = 'em_doca'    and new.status = 'concluido')) then
      raise exception 'Sem permissão: a portaria registra chegada, saída e não comparecimento. Quem chama para a doca é o operador.';
    end if;
    if (to_jsonb(new) - array['status', 'fim', 'periodo'])
       is distinct from (to_jsonb(old) - array['status', 'fim', 'periodo']) then
      raise exception 'Sem permissão: a portaria só altera a situação do agendamento.';
    end if;
  end if;

  return new;
end $$;

-- Eventos e avisos: em_doca guarda a doca e avisa o motorista
create or replace function trg_agendamento_pos_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_evento  evento_t;
  v_usuario uuid := (select id from usuarios where id = auth.uid());
  v_detalhe jsonb := '{}';
begin
  if tg_op = 'INSERT' then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, 'criado', v_usuario, jsonb_build_object('origem', new.origem));
  end if;

  -- Troca de doca de quem já está em doca: registra e avisa o motorista da nova doca
  if tg_op = 'UPDATE' and new.status = 'em_doca' and old.status = 'em_doca'
     and new.doca_id is distinct from old.doca_id then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, 'em_doca', v_usuario,
            jsonb_build_object('doca_id', new.doca_id,
                               'doca', (select nome from docas where id = new.doca_id),
                               'doca_anterior', (select nome from docas where id = old.doca_id),
                               'troca', true));
    if new.motorista_whatsapp is not null then
      insert into notificacoes (empresa_id, agendamento_id, canal, destino, template)
      values (new.empresa_id, new.id, 'whatsapp', new.motorista_whatsapp, 'chamado_para_doca');
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  v_evento := case new.status
    when 'confirmado' then 'aprovado'  when 'recusado'  then 'recusado'
    when 'cancelado'  then 'cancelado' when 'chegou'    then 'chegou'
    when 'em_doca'    then 'em_doca'   when 'concluido' then 'concluido'
    when 'no_show'    then 'no_show'   else null end;

  if new.status = 'em_doca' then
    v_detalhe := jsonb_build_object('doca_id', new.doca_id,
                                    'doca', (select nome from docas where id = new.doca_id));
  end if;

  if v_evento is not null then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, v_evento, v_usuario, v_detalhe);
  end if;

  if new.status = 'no_show' and new.transportadora_id is not null then
    update transportadoras t
       set faltas = t.faltas + 1, bloqueada = (t.faltas + 1) >= u.limite_faltas
      from unidades u
     where t.id = new.transportadora_id and u.id = new.unidade_id;
  end if;

  if new.motorista_whatsapp is not null and new.status in ('confirmado', 'recusado', 'em_doca') then
    insert into notificacoes (empresa_id, agendamento_id, canal, destino, template)
    values (new.empresa_id, new.id, 'whatsapp', new.motorista_whatsapp,
            case new.status when 'confirmado' then 'agendamento_confirmado'
                            when 'recusado'   then 'agendamento_recusado'
                            else 'chamado_para_doca' end);
  end if;

  return new;
end $$;

-- Dispara também quando só a doca muda (troca de doca)
drop trigger if exists agendamento_pos_status on agendamentos;
create trigger agendamento_pos_status
  after insert or update of status, doca_id on agendamentos
  for each row execute function trg_agendamento_pos_status();

-- ---------------------------------------------------------------------
-- 6. Funções do link público
-- ---------------------------------------------------------------------
drop function if exists horarios_livres(text, date, uuid, operacao_t);   -- assinatura antiga (devolvia doca)

create or replace function horarios_livres(
  p_slug           text,
  p_dia            date,
  p_tipo_carga_id  uuid,
  p_operacao       operacao_t,
  p_qtd_paletes    int default null
)
returns table (inicio timestamptz, fim timestamptz, vagas int)
language sql stable security definer set search_path = public as $$
  with u as (
    select id, fuso_horario, antecedencia_min_h from unidades where slug_publico = p_slug
  ),
  dur as (
    select duracao_agendamento(t.id, p_qtd_paletes) as minutos
      from tipos_carga t join u on t.unidade_id = u.id
     where t.id = p_tipo_carga_id and t.ativo
  ),
  candidatos as (
    select u.id as unidade_id, u.antecedencia_min_h,
           (s.ts at time zone u.fuso_horario)                                      as inicio,
           (s.ts at time zone u.fuso_horario) + make_interval(mins => dur.minutos) as fim
      from u cross join dur
      join janelas_unidade j on j.unidade_id = u.id and j.dia_semana = extract(dow from p_dia)
      cross join lateral generate_series(
        p_dia + j.hora_inicio,
        p_dia + j.hora_fim - make_interval(mins => dur.minutos),   -- termina até o fechamento
        make_interval(mins => j.intervalo_slot_min)) as s(ts)
  )
  select c.inicio, c.fim, v.vagas
    from candidatos c
    cross join lateral (
      select coalesce(vagas_no_periodo(c.unidade_id, p_operacao, c.inicio, c.fim), 0) as vagas) v
   where c.inicio >= now() + make_interval(hours => c.antecedencia_min_h)
     and v.vagas > 0
   order by c.inicio
$$;

create or replace function unidade_publica(p_slug text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'nome', u.nome,
           'antecedencia_min_h', u.antecedencia_min_h,
           'tem_horario', exists (select 1 from janelas_unidade j where j.unidade_id = u.id),
           'aceita_descarga', coalesce(u.capacidade_descarga, 1) > 0
               and exists (select 1 from docas d where d.unidade_id = u.id and d.ativa and doca_atende(d.operacao, 'descarga')),
           'aceita_carga', coalesce(u.capacidade_carga, 1) > 0
               and exists (select 1 from docas d where d.unidade_id = u.id and d.ativa and doca_atende(d.operacao, 'carga')),
           'tipos', coalesce((
             select jsonb_agg(jsonb_build_object('id', t.id, 'nome', t.nome, 'duracao_min', t.duracao_min,
                                                 'minutos_por_palete', t.minutos_por_palete)
                              order by t.duracao_min, t.nome)
               from tipos_carga t
              where t.unidade_id = u.id and t.ativo), '[]'::jsonb))
    from unidades u
   where u.slug_publico = p_slug
$$;

-- Mesma assinatura do 0005
create or replace function solicitar_agendamento(
  p_slug           text,
  p_operacao       operacao_t,
  p_tipo_carga_id  uuid,
  p_inicio         timestamptz,
  p_motorista_id   uuid,
  p_placa          text,
  p_nota_fiscal    text  default null,
  p_qtd_paletes    int   default null,
  p_observacao     text  default null,
  p_notas          jsonb default '[]'
)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_u       unidades;
  v_forn    fornecedores;
  v_mot     motoristas;
  v_transp  transportadoras;
  v_tipo    tipos_carga;
  v_placa   text := upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_id      uuid;
  v_codigo  text;
  v_prefixo text;
  v_resumo  text;
begin
  select * into v_u from unidades where slug_publico = p_slug;
  if not found then
    raise exception 'Link de agendamento não encontrado';
  end if;

  select * into v_forn from fornecedores where id = meu_fornecedor();
  if not found or v_forn.empresa_id <> v_u.empresa_id then
    raise exception 'Entre com a conta do seu fornecedor para agendar.';
  end if;

  select * into v_mot from motoristas where id = p_motorista_id and ativo;
  if not found then
    raise exception 'Motorista não encontrado.';
  end if;
  select * into v_transp from transportadoras
   where id = v_mot.transportadora_id and fornecedor_id = v_forn.id and ativa;
  if not found then
    raise exception 'Motorista não encontrado.';
  end if;
  if v_transp.bloqueada then
    raise exception 'Transportadora bloqueada por faltas. Fale com o armazém.';
  end if;

  if v_placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then
    raise exception 'Placa inválida. Use o formato ABC1234 ou ABC1D23.';
  end if;

  select * into v_tipo from tipos_carga where id = p_tipo_carga_id and unidade_id = v_u.id and ativo;
  if not found then
    raise exception 'Tipo de carga não encontrado.';
  end if;
  if p_qtd_paletes is not null and (p_qtd_paletes < 0 or p_qtd_paletes > 100) then
    raise exception 'A quantidade de paletes deve ficar entre 0 e 100.';
  end if;
  if v_tipo.minutos_por_palete > 0 and coalesce(p_qtd_paletes, 0) < 1 then
    raise exception 'Informe a quantidade de paletes: o tempo de descarga depende dela.';
  end if;

  -- Notas: no máximo 30, cada uma com arquivo do próprio fornecedor (ou só o número)
  if jsonb_typeof(coalesce(p_notas, '[]')) <> 'array' or jsonb_array_length(coalesce(p_notas, '[]')) > 30 then
    raise exception 'Envie no máximo 30 notas por agendamento.';
  end if;
  v_prefixo := v_forn.empresa_id::text || '/' || v_forn.id::text || '/';
  if exists (select 1 from jsonb_array_elements(coalesce(p_notas, '[]')) n
              where coalesce(n->>'arquivo_path', '') <> ''
                and left(n->>'arquivo_path', length(v_prefixo)) <> v_prefixo) then
    raise exception 'Arquivo de nota inválido.';
  end if;

  -- Trava a agenda da unidade e confere janela, grade, antecedência e vaga
  perform trava_agenda_unidade(v_u.id);
  if not exists (
       select 1 from horarios_livres(p_slug, (p_inicio at time zone v_u.fuso_horario)::date,
                                     p_tipo_carga_id, p_operacao, p_qtd_paletes) h
        where h.inicio = p_inicio) then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  -- Resumo dos números para a coluna nota_fiscal (usada nas telas e buscas)
  select nullif(string_agg(distinct nullif(trim(n->>'numero'), ''), ', '), '')
    into v_resumo
    from jsonb_array_elements(coalesce(p_notas, '[]')) n;

  insert into agendamentos (
    empresa_id, unidade_id, fornecedor_id, transportadora_id, motorista_id, tipo_carga_id,
    operacao, inicio, status, fornecedor, nota_fiscal, qtd_paletes, placa, motorista_nome,
    motorista_whatsapp, observacao, origem)
  values (
    v_u.empresa_id, v_u.id, v_forn.id, v_transp.id, v_mot.id, p_tipo_carga_id,
    p_operacao, p_inicio,
    case when v_u.aprovacao_automatica then 'confirmado'::status_agendamento_t
         else 'solicitado'::status_agendamento_t end,
    v_forn.nome, left(coalesce(v_resumo, nullif(trim(p_nota_fiscal), '')), 200), p_qtd_paletes, v_placa,
    v_mot.nome, v_mot.whatsapp, p_observacao, 'link')
  returning id, codigo into v_id, v_codigo;
  -- (o trigger de capacidade confere de novo, sob a mesma trava)

  insert into notas_fiscais (
    empresa_id, agendamento_id, fornecedor_id, numero, serie, chave, emitente_nome, emitente_cnpj,
    destinatario_nome, destinatario_doc, data_emissao, valor_total, peso_bruto_kg, peso_liquido_kg,
    volumes, especie, pedidos, itens, arquivo_path, arquivo_tipo, arquivo_nome)
  select v_forn.empresa_id, v_id, v_forn.id,
         left(nullif(trim(n.numero), ''), 20), left(nullif(trim(n.serie), ''), 5),
         case when n.chave ~ '^[0-9]{44}$' then n.chave end,
         left(n.emitente_nome, 120), left(n.emitente_cnpj, 20),
         left(n.destinatario_nome, 120), left(n.destinatario_doc, 20),
         n.data_emissao, n.valor_total, n.peso_bruto_kg, n.peso_liquido_kg,
         n.volumes, left(n.especie, 40),
         coalesce((select array_agg(left(trim(p), 60)) from unnest(n.pedidos[1:20]) p where trim(p) <> ''), '{}'),
         case when jsonb_typeof(n.itens) = 'array' and jsonb_array_length(n.itens) <= 500 then n.itens else '[]' end,
         nullif(n.arquivo_path, ''),
         case when n.arquivo_tipo in ('xml', 'pdf') then n.arquivo_tipo end,
         left(n.arquivo_nome, 200)
    from jsonb_to_recordset(coalesce(p_notas, '[]')) as n(
           numero text, serie text, chave text, emitente_nome text, emitente_cnpj text,
           destinatario_nome text, destinatario_doc text, data_emissao timestamptz,
           valor_total numeric, peso_bruto_kg numeric, peso_liquido_kg numeric,
           volumes int, especie text, pedidos text[], itens jsonb, arquivo_path text, arquivo_tipo text, arquivo_nome text)
  on conflict do nothing;

  return v_codigo;
end $$;

-- Horário da unidade gravado de uma vez (a política de admin vale: a função roda como quem chama)
create or replace function salvar_janelas_unidade(p_unidade uuid, p_janelas jsonb)
returns void language plpgsql security invoker set search_path = public as $$
declare v_empresa uuid;
begin
  if not tenho_papel('{admin}') then
    raise exception using errcode = 'AD003', message = 'Só administradores alteram o horário.';
  end if;
  select empresa_id into v_empresa from unidades where id = p_unidade and empresa_id = minha_empresa();
  if v_empresa is null then
    raise exception using errcode = 'AD003', message = 'Unidade não encontrada.';
  end if;
  delete from janelas_unidade where unidade_id = p_unidade;
  insert into janelas_unidade (empresa_id, unidade_id, dia_semana, hora_inicio, hora_fim, intervalo_slot_min)
  select v_empresa, p_unidade, j.dia_semana, j.hora_inicio, j.hora_fim, j.intervalo_slot_min
    from jsonb_to_recordset(coalesce(p_janelas, '[]')) as j(
           dia_semana smallint, hora_inicio time, hora_fim time, intervalo_slot_min int);
end $$;

-- ---------------------------------------------------------------------
-- 7. Permissões das funções
-- ---------------------------------------------------------------------
revoke execute on function vagas_no_periodo(uuid, operacao_t, timestamptz, timestamptz, uuid) from public, anon, authenticated;
revoke execute on function trava_agenda_unidade(uuid) from public, anon, authenticated;
revoke execute on function duracao_agendamento(uuid, int) from public, anon;
grant  execute on function duracao_agendamento(uuid, int) to authenticated;
grant  execute on function horarios_livres(text, date, uuid, operacao_t, int) to anon, authenticated;
grant  execute on function unidade_publica(text) to anon, authenticated;
revoke execute on function salvar_janelas_unidade(uuid, jsonb) from public, anon;
grant  execute on function salvar_janelas_unidade(uuid, jsonb) to authenticated;
revoke execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, text, text, int, text, jsonb)
  from public, anon;
grant  execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, text, text, int, text, jsonb)
  to authenticated;

commit;
