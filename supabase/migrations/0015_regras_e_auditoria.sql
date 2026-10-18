-- 0015: correções da auditoria e regras novas
--  * aprovação automática como padrão (pedido entra confirmado se o horário estiver livre)
--  * bloqueio por faltas opcional: padrão "Nunca bloquear"; faltas contam também por fornecedor
--  * fornecedor cancela e remarca os próprios agendamentos; limite diário opcional por fornecedor
--  * rotina automática: não comparecimento, pedidos vencidos e alerta de estadia
--  * horários de cada etapa (chegada, doca, liberação, saída) gravados no agendamento
--  * histórico de liberação de entrada e de remarcação
--  * várias janelas por dia e turno que passa da meia-noite
--  * desempenho: políticas com (select ...) e índices
--  * chaves compostas para não misturar cadastros de empresas diferentes
--  * conferência da chave da NF-e e alertas da nota
--
-- Rode no SQL Editor do Supabase, em ordem (depois da anterior), uma vez.

-- Valores novos de enum ficam fora da transação
alter type evento_t add value if not exists 'reagendado';
alter type evento_t add value if not exists 'liberado_entrada';
alter type evento_t add value if not exists 'estadia_excedida';

begin;

-- ---------------------------------------------------------------------
-- 1. Configurações novas da unidade e do fornecedor
-- ---------------------------------------------------------------------
alter table unidades alter column aprovacao_automatica set default true;

alter table unidades drop constraint if exists unidades_limite_faltas_check;
alter table unidades alter column limite_faltas drop not null;
alter table unidades alter column limite_faltas set default null;   -- null = nunca bloquear
alter table unidades add constraint unidades_limite_faltas_check
  check (limite_faltas is null or limite_faltas between 1 and 50);

-- Novos padrões aplicados às unidades existentes SÓ na primeira execução desta migration
-- (se a migration for rodada de novo, não desfaz o que o administrador escolheu depois)
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'unidades'
                    and column_name = 'limite_diario_fornecedor') then
    update unidades set aprovacao_automatica = true, limite_faltas = null;
    update transportadoras set bloqueada = false where bloqueada;
  end if;
end $$;

alter table unidades add column if not exists limite_diario_fornecedor int
  check (limite_diario_fornecedor is null or limite_diario_fornecedor between 1 and 200);
alter table unidades add column if not exists tolerancia_no_show_min int not null default 120
  check (tolerancia_no_show_min between 30 and 1440);
alter table unidades add column if not exists limite_espera_min int not null default 300
  check (limite_espera_min between 30 and 1440);
alter table unidades add column if not exists rotina_em timestamptz;

alter table fornecedores add column if not exists faltas int not null default 0;
alter table fornecedores add column if not exists bloqueado boolean not null default false;

-- ---------------------------------------------------------------------
-- 2. Horários de cada etapa no próprio agendamento (indicadores e estadia)
-- ---------------------------------------------------------------------
alter table agendamentos add column if not exists chegou_em   timestamptz;
alter table agendamentos add column if not exists em_doca_em  timestamptz;
alter table agendamentos add column if not exists liberado_em timestamptz;
alter table agendamentos add column if not exists saiu_em     timestamptz;

update agendamentos a set
  chegou_em   = (select min(e.ocorrido_em) from eventos_agendamento e where e.agendamento_id = a.id and e.tipo::text = 'chegou'),
  em_doca_em  = (select min(e.ocorrido_em) from eventos_agendamento e where e.agendamento_id = a.id and e.tipo::text = 'em_doca'),
  liberado_em = (select min(e.ocorrido_em) from eventos_agendamento e where e.agendamento_id = a.id and e.tipo::text = 'liberado'),
  saiu_em     = (select min(e.ocorrido_em) from eventos_agendamento e where e.agendamento_id = a.id and e.tipo::text = 'concluido')
 where a.status::text in ('chegou', 'em_doca', 'liberado', 'concluido');

-- Roda depois da checagem de permissão (gatilhos BEFORE rodam em ordem alfabética)
create or replace function trg_agendamento_horarios()
returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status then
    case new.status::text
      when 'chegou'    then new.chegou_em   := coalesce(new.chegou_em, now());
      when 'em_doca'   then new.em_doca_em  := coalesce(new.em_doca_em, now());
      when 'liberado'  then new.liberado_em := coalesce(new.liberado_em, now());
      when 'concluido' then new.saiu_em     := coalesce(new.saiu_em, now());
                            new.liberado_em := coalesce(new.liberado_em, now());
      else null;
    end case;
  end if;
  return new;
end $$;
drop trigger if exists agendamento_zz_horarios on agendamentos;
create trigger agendamento_zz_horarios before update of status on agendamentos
  for each row execute function trg_agendamento_horarios();


-- ---------------------------------------------------------------------
-- 3. Ciclo de status: remarcação volta para "solicitado" quando precisa de aprovação;
--    não se aprova pedido cujo horário já passou
-- ---------------------------------------------------------------------
create or replace function trg_agendamento_valida_status()
returns trigger language plpgsql as $$
begin
  if new.status = old.status then
    return new;
  end if;
  if not (
       (old.status::text = 'solicitado' and new.status::text in ('confirmado', 'recusado', 'cancelado', 'chegou'))
    or (old.status::text = 'confirmado' and new.status::text in ('chegou', 'cancelado', 'no_show', 'solicitado'))
    or (old.status::text = 'chegou'     and new.status::text in ('em_doca', 'cancelado'))
    or (old.status::text = 'em_doca'    and new.status::text in ('liberado', 'concluido'))
    or (old.status::text = 'liberado'   and new.status::text = 'concluido')
  ) then
    raise exception 'Mudança de status inválida: % -> %', old.status, new.status;
  end if;
  if old.status::text = 'confirmado' and new.status::text = 'solicitado'
     and coalesce(current_setting('agendadoca.sistema', true), '') <> '1' then
    raise exception 'Mudança de status inválida: % -> %', old.status, new.status;
  end if;
  if old.status::text = 'solicitado' and new.status::text = 'confirmado' and new.inicio < now() then
    raise exception using errcode = 'AD004',
      message = 'O horário deste pedido já passou. Recuse o pedido ou peça ao fornecedor para remarcar.';
  end if;
  if new.status::text = 'em_doca' and new.precisa_liberacao then
    raise exception using errcode = 'AD002',
      message = 'Este caminhão chegou sem o agendamento aprovado. Libere a entrada antes de chamar para a doca.';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 4. Histórico: liberação de entrada, remarcação; faltas por fornecedor e bloqueio opcional
-- ---------------------------------------------------------------------
create or replace function trg_agendamento_pos_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_evento  text;
  v_usuario uuid := (select id from usuarios where id = auth.uid());
  v_detalhe jsonb := '{}';
  v_limite  int;
begin
  if tg_op = 'INSERT' then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, 'criado', v_usuario, jsonb_build_object('origem', new.origem));
    if new.status::text = 'confirmado' then
      insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe, ocorrido_em)
      values (new.empresa_id, new.id, 'aprovado', v_usuario, jsonb_build_object('automatico', true),
              now() + interval '1 millisecond');
    end if;
    return new;
  end if;

  -- Remarcação (mudou o horário)
  if new.inicio is distinct from old.inicio then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, 'reagendado'::text::evento_t, v_usuario,
            jsonb_build_object('de', old.inicio, 'para', new.inicio));
  end if;

  -- Operador liberou a entrada de quem chegou sem aprovação
  if old.precisa_liberacao and not new.precisa_liberacao and new.status::text = 'chegou' then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, 'liberado_entrada'::text::evento_t, v_usuario, '{}');
  end if;

  -- Troca de doca de quem já está em doca
  if new.status::text = 'em_doca' and old.status::text = 'em_doca'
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

  if new.status is not distinct from old.status then
    return new;
  end if;

  v_evento := case new.status::text
    when 'confirmado' then 'aprovado'  when 'recusado'  then 'recusado'
    when 'cancelado'  then 'cancelado' when 'chegou'    then 'chegou'
    when 'em_doca'    then 'em_doca'   when 'concluido' then 'concluido'
    when 'no_show'    then 'no_show'   when 'liberado'  then 'liberado'
    else null end;

  if new.status::text = 'em_doca' then
    v_detalhe := jsonb_build_object('doca_id', new.doca_id,
                                    'doca', (select nome from docas where id = new.doca_id));
  elsif new.status::text in ('cancelado', 'recusado') and new.motivo_recusa is not null then
    v_detalhe := jsonb_build_object('motivo', new.motivo_recusa);
  elsif new.status::text = 'solicitado' then
    v_detalhe := jsonb_build_object('aguardando_aprovacao', true);
  end if;

  if v_evento is not null then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, v_evento::evento_t, v_usuario, v_detalhe);
  end if;

  if new.status::text = 'no_show' then
    select limite_faltas into v_limite from unidades where id = new.unidade_id;
    if new.transportadora_id is not null then
      update transportadoras t
         set faltas = t.faltas + 1,
             bloqueada = t.bloqueada or (v_limite is not null and t.faltas + 1 >= v_limite)
       where t.id = new.transportadora_id;
    end if;
    if new.fornecedor_id is not null then
      update fornecedores f
         set faltas = f.faltas + 1,
             bloqueado = f.bloqueado or (v_limite is not null and f.faltas + 1 >= v_limite)
       where f.id = new.fornecedor_id;
    end if;
  end if;

  if new.motorista_whatsapp is not null and new.status::text in ('confirmado', 'recusado', 'em_doca') then
    insert into notificacoes (empresa_id, agendamento_id, canal, destino, template)
    values (new.empresa_id, new.id, 'whatsapp', new.motorista_whatsapp,
            case new.status::text when 'confirmado' then 'agendamento_confirmado'
                                  when 'recusado'   then 'agendamento_recusado'
                                  else 'chamado_para_doca' end);
  end if;

  return new;
end $$;

drop trigger if exists agendamento_pos_status on agendamentos;
create trigger agendamento_pos_status
  after insert or update of status, doca_id, inicio, precisa_liberacao on agendamentos
  for each row execute function trg_agendamento_pos_status();

-- ---------------------------------------------------------------------
-- 5. Janelas: várias por dia e turno que passa da meia-noite
-- ---------------------------------------------------------------------
alter table janelas_unidade drop constraint if exists janelas_unidade_unidade_id_dia_semana_key;
alter table janelas_unidade drop constraint if exists janelas_unidade_check;
alter table janelas_unidade add constraint janelas_unidade_check check (hora_fim <> hora_inicio);

create or replace function salvar_janelas_unidade(p_unidade uuid, p_janelas jsonb)
returns void language plpgsql set search_path = public as $$
declare v_empresa uuid;
begin
  if not tenho_papel('{admin}') then
    raise exception using errcode = 'AD003', message = 'Só administradores alteram o horário.';
  end if;
  select empresa_id into v_empresa from unidades where id = p_unidade and empresa_id = minha_empresa();
  if v_empresa is null then
    raise exception using errcode = 'AD003', message = 'Unidade não encontrada.';
  end if;
  if jsonb_typeof(coalesce(p_janelas, '[]')) <> 'array' or jsonb_array_length(coalesce(p_janelas, '[]')) > 70 then
    raise exception using errcode = 'AD003', message = 'Horários inválidos.';
  end if;
  delete from janelas_unidade where unidade_id = p_unidade;
  insert into janelas_unidade (empresa_id, unidade_id, dia_semana, hora_inicio, hora_fim, intervalo_slot_min)
  select v_empresa, p_unidade, j.dia_semana, j.hora_inicio, j.hora_fim, j.intervalo_slot_min
    from jsonb_to_recordset(coalesce(p_janelas, '[]')) as j(
           dia_semana smallint, hora_inicio time, hora_fim time, intervalo_slot_min int);
  -- Turnos não podem se sobrepor (nem o turno da noite com o começo do dia seguinte).
  -- Cada turno vira um intervalo na semana (2000-01-02 é um domingo); repete-se uma semana antes
  -- e uma depois para pegar o sábado à noite que invade o domingo.
  if exists (
    with t as (
      select j.id,
             tsrange(base + j.hora_inicio,
                     base + j.hora_fim + case when j.hora_fim < j.hora_inicio then interval '1 day' else interval '0' end) as r
        from janelas_unidade j
        cross join lateral (select ('2000-01-02'::date + j.dia_semana + s * 7)::timestamp as base
                              from generate_series(-1, 1) s) b
       where j.unidade_id = p_unidade
    )
    select 1 from t a join t b on a.id < b.id and a.r && b.r) then
    raise exception using errcode = 'AD003', message = 'Há turnos que se sobrepõem (confira também o turno da noite com o dia seguinte).';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. Vagas: mesma regra, consulta mais rápida (sem OR, usa os índices)
-- ---------------------------------------------------------------------
create or replace function vagas_no_periodo(
  p_unidade uuid, p_operacao operacao_t, p_inicio timestamptz, p_fim timestamptz, p_ignorar uuid default null)
returns integer language sql stable security definer set search_path = public as $$
  with u as (
    select case p_operacao when 'descarga' then capacidade_descarga else capacidade_carga end as limite
      from unidades where id = p_unidade
  ),
  brutos as (
    -- Agendamentos que se sobrepõem ao período
    select a.operacao, a.inicio, a.fim, a.periodo, a.status
      from agendamentos a
     where a.unidade_id = p_unidade
       and a.status in ('solicitado', 'confirmado', 'chegou', 'em_doca')
       and a.periodo && tstzrange(p_inicio, p_fim, '[)')
       and a.id is distinct from p_ignorar
    union all
    -- Quem está no pátio ou na doca e já passou do horário previsto
    select a.operacao, a.inicio, a.fim, a.periodo, a.status
      from agendamentos a
     where a.unidade_id = p_unidade
       and a.status in ('chegou', 'em_doca')
       and a.fim < p_fim
       and not (a.periodo && tstzrange(p_inicio, p_fim, '[)'))
       and a.id is distinct from p_ignorar
  ),
  -- Atrasado no pátio/doca: conta como ocupado até pelo menos 30 min a partir de agora
  ativos as (
    select x.operacao, x.inicio, x.periodo
      from (select b.operacao, b.inicio,
                   case when b.status in ('chegou', 'em_doca')
                        then tstzrange(b.inicio, greatest(b.fim, now() + interval '30 minutes'), '[)')
                        else b.periodo end as periodo
              from brutos b) x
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
revoke execute on function vagas_no_periodo(uuid, operacao_t, timestamptz, timestamptz, uuid) from public, anon, authenticated;

-- Horários livres de uma unidade num dia (base comum do link, do painel e da remarcação).
-- Considera várias janelas por dia e janelas que passam da meia-noite.
create or replace function horarios_unidade(
  p_unidade uuid, p_dia date, p_tipo_carga_id uuid, p_operacao operacao_t,
  p_qtd_paletes int, p_ignorar uuid, p_min_inicio timestamptz)
returns table (inicio timestamptz, fim timestamptz, vagas int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_u   unidades;
  v_dur int;
begin
  if p_dia is null or p_dia < current_date - 1 or p_dia > current_date + 120 then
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
  if not found or p_dia > current_date + 90 then
    return;
  end if;
  return query
    select h.inicio, h.fim, h.vagas
      from horarios_unidade(v_u.id, p_dia, p_tipo_carga_id, p_operacao, p_qtd_paletes, null,
                            now() + make_interval(hours => v_u.antecedencia_min_h)) h;
end $$;

-- Remarcação pelo fornecedor: ignora o próprio agendamento na conta das vagas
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
  if p_dia > current_date + 90 then
    return;
  end if;
  return query
    select h.inicio, h.fim, h.vagas
      from horarios_unidade(v_u.id, p_dia, v_ag.tipo_carga_id, v_ag.operacao, p_qtd_paletes, v_ag.id,
                            now() + make_interval(hours => v_u.antecedencia_min_h)) h;
end $$;

create or replace function horarios_internos(
  p_dia date, p_tipo_carga_id uuid, p_operacao operacao_t, p_qtd_paletes int, p_ignorar uuid default null)
returns table (inicio timestamptz, fim timestamptz, vagas int)
language plpgsql stable security definer set search_path = public as $$
declare v_u unidades;
begin
  if not sou('{admin,planejador}') then
    raise exception 'Sem permissão.';
  end if;
  select u.* into v_u from unidades u where u.empresa_id = minha_empresa() order by u.criado_em limit 1;
  if v_u.id is null then
    return;
  end if;
  -- só ignora um agendamento da própria empresa
  if p_ignorar is not null and not exists (select 1 from agendamentos where id = p_ignorar and empresa_id = v_u.empresa_id) then
    p_ignorar := null;
  end if;
  return query
    select h.inicio, h.fim, h.vagas
      from horarios_unidade(v_u.id, p_dia, p_tipo_carga_id, p_operacao, p_qtd_paletes, p_ignorar, now()) h;
end $$;

revoke execute on function horarios_remarcar(uuid, date, int) from public, anon;
grant  execute on function horarios_remarcar(uuid, date, int) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Cadastros: chaves compostas (nada aponta para cadastro de outra empresa)
-- ---------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'fornecedores_id_empresa_key') then
    alter table fornecedores add constraint fornecedores_id_empresa_key unique (id, empresa_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'transportadoras_id_empresa_key') then
    alter table transportadoras add constraint transportadoras_id_empresa_key unique (id, empresa_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'motoristas_id_empresa_key') then
    alter table motoristas add constraint motoristas_id_empresa_key unique (id, empresa_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'transportadoras_fornecedor_mesma_empresa') then
    alter table transportadoras add constraint transportadoras_fornecedor_mesma_empresa
      foreign key (fornecedor_id, empresa_id) references fornecedores (id, empresa_id) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'motoristas_transportadora_mesma_empresa') then
    alter table motoristas add constraint motoristas_transportadora_mesma_empresa
      foreign key (transportadora_id, empresa_id) references transportadoras (id, empresa_id) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'agendamentos_fornecedor_mesma_empresa') then
    alter table agendamentos add constraint agendamentos_fornecedor_mesma_empresa
      foreign key (fornecedor_id, empresa_id) references fornecedores (id, empresa_id) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'agendamentos_transportadora_mesma_empresa') then
    alter table agendamentos add constraint agendamentos_transportadora_mesma_empresa
      foreign key (transportadora_id, empresa_id) references transportadoras (id, empresa_id) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'agendamentos_motorista_mesma_empresa') then
    alter table agendamentos add constraint agendamentos_motorista_mesma_empresa
      foreign key (motorista_id, empresa_id) references motoristas (id, empresa_id) not valid;
  end if;
end $$;

create or replace function validar_veiculo(
  p_fornecedor uuid, p_transportadora_id uuid, p_motorista_id uuid, p_placa text,
  out transportadora_id uuid, out motorista_id uuid, out motorista_nome text, out motorista_whatsapp text, out placa text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_mot    motoristas;
  v_transp transportadoras;
  v_emp    uuid := (select empresa_id from fornecedores where id = p_fornecedor);
begin
  placa := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  if placa is not null and placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then
    raise exception 'Placa inválida. Use o formato ABC1234 ou ABC1D23.';
  end if;

  if p_motorista_id is not null then
    select * into v_mot from motoristas m where m.id = p_motorista_id and m.ativo and m.empresa_id = v_emp;
    if not found then
      raise exception 'Motorista não encontrado.';
    end if;
    if p_transportadora_id is not null and p_transportadora_id <> v_mot.transportadora_id then
      raise exception 'O motorista não é dessa transportadora.';
    end if;
    motorista_id       := v_mot.id;
    motorista_nome     := v_mot.nome;
    motorista_whatsapp := v_mot.whatsapp;
  end if;

  if coalesce(v_mot.transportadora_id, p_transportadora_id) is not null then
    select * into v_transp from transportadoras t
     where t.id = coalesce(v_mot.transportadora_id, p_transportadora_id)
       and t.fornecedor_id = p_fornecedor and t.empresa_id = v_emp and t.ativa;
    if not found then
      raise exception 'Transportadora não encontrada.';
    end if;
    if v_transp.bloqueada then
      raise exception 'Transportadora bloqueada por faltas. Fale com o armazém.';
    end if;
    transportadora_id := v_transp.id;
  end if;
end $$;
revoke execute on function validar_veiculo(uuid, uuid, uuid, text) from public, anon, authenticated;

-- Fornecedor desativado perde o acesso ao portal
create or replace function meu_fornecedor()
returns uuid language sql stable security definer set search_path = public as $$
  select uf.fornecedor_id
    from usuarios_fornecedor uf
    join fornecedores f on f.id = uf.fornecedor_id and f.ativo
   where uf.id = auth.uid()
$$;

-- Admin retira o acesso de uma pessoa do fornecedor
create or replace function remover_usuario_fornecedor(p_usuario uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not sou('{admin}') then
    raise exception 'Sem permissão.';
  end if;
  delete from usuarios_fornecedor where id = p_usuario and empresa_id = minha_empresa();
  if not found then
    raise exception 'Usuário não encontrado.';
  end if;
end $$;
revoke execute on function remover_usuario_fornecedor(uuid) from public, anon;
grant  execute on function remover_usuario_fornecedor(uuid) to authenticated;

-- Admin zera as faltas e desbloqueia fornecedor (e as transportadoras dele)
create or replace function desbloquear_fornecedor(p_fornecedor uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not sou('{admin}') then
    raise exception 'Sem permissão.';
  end if;
  update fornecedores set faltas = 0, bloqueado = false where id = p_fornecedor and empresa_id = minha_empresa();
  if not found then
    raise exception 'Fornecedor não encontrado.';
  end if;
  update transportadoras set faltas = 0, bloqueada = false where fornecedor_id = p_fornecedor;
end $$;
revoke execute on function desbloquear_fornecedor(uuid) from public, anon;
grant  execute on function desbloquear_fornecedor(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 8. Pedido do fornecedor: bloqueio, limite diário e aprovação automática
-- ---------------------------------------------------------------------
create or replace function conferir_fornecedor_pode_agendar(
  p_fornecedor fornecedores, p_unidade unidades, p_inicio timestamptz, p_ignorar uuid)
returns void language plpgsql stable security definer set search_path = public as $$
declare v_dia date := (p_inicio at time zone p_unidade.fuso_horario)::date;
begin
  if not p_fornecedor.ativo then
    raise exception 'Seu cadastro de fornecedor está desativado. Fale com o armazém.';
  end if;
  if p_fornecedor.bloqueado then
    raise exception 'Seu cadastro está bloqueado por faltas (não comparecimento). Fale com o armazém.';
  end if;
  if p_unidade.limite_diario_fornecedor is not null and (
       select count(*) from agendamentos a
        where a.fornecedor_id = p_fornecedor.id and a.unidade_id = p_unidade.id
          and a.status::text not in ('cancelado', 'recusado')
          and a.id is distinct from p_ignorar
          and (a.inicio at time zone p_unidade.fuso_horario)::date = v_dia
     ) >= p_unidade.limite_diario_fornecedor then
    raise exception 'Limite de % agendamento(s) por dia para o seu fornecedor atingido neste dia.',
      p_unidade.limite_diario_fornecedor;
  end if;
end $$;
revoke execute on function conferir_fornecedor_pode_agendar(fornecedores, unidades, timestamptz, uuid) from public, anon, authenticated;

create or replace function solicitar_agendamento(
  p_slug text, p_operacao operacao_t, p_tipo_carga_id uuid, p_inicio timestamptz, p_qtd_paletes int,
  p_transportadora_id uuid default null, p_motorista_id uuid default null, p_placa text default null,
  p_observacao text default null, p_notas jsonb default '[]')
returns text language plpgsql security definer set search_path = public as $$
declare
  v_u      unidades;
  v_forn   fornecedores;
  v_veic   record;
  v_id     uuid;
  v_codigo text;
begin
  select * into v_u from unidades where slug_publico = p_slug;
  if not found then
    raise exception 'Link de agendamento não encontrado';
  end if;

  select * into v_forn from fornecedores where id = meu_fornecedor();
  if not found or v_forn.empresa_id <> v_u.empresa_id then
    raise exception 'Entre com a conta do seu fornecedor para agendar.';
  end if;

  if p_qtd_paletes is null or p_qtd_paletes < 1 or p_qtd_paletes > 100 then
    raise exception 'Informe a quantidade de paletes (1 a 100).';
  end if;
  if not exists (select 1 from tipos_carga where id = p_tipo_carga_id and unidade_id = v_u.id and ativo) then
    raise exception 'Tipo de carga não encontrado.';
  end if;
  if jsonb_typeof(coalesce(p_notas, '[]')) <> 'array' or jsonb_array_length(coalesce(p_notas, '[]')) > 30 then
    raise exception 'Envie no máximo 30 notas por agendamento.';
  end if;

  select * into v_veic from validar_veiculo(v_forn.id, p_transportadora_id, p_motorista_id, p_placa);

  perform trava_agenda_unidade(v_u.id);
  perform conferir_fornecedor_pode_agendar(v_forn, v_u, p_inicio, null);
  if not exists (
       select 1 from horarios_livres(p_slug, (p_inicio at time zone v_u.fuso_horario)::date,
                                     p_tipo_carga_id, p_operacao, p_qtd_paletes) h
        where h.inicio = p_inicio) then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  insert into agendamentos (
    empresa_id, unidade_id, fornecedor_id, transportadora_id, motorista_id, tipo_carga_id,
    operacao, inicio, status, fornecedor, qtd_paletes, placa, motorista_nome,
    motorista_whatsapp, observacao, origem)
  values (
    v_u.empresa_id, v_u.id, v_forn.id, v_veic.transportadora_id, v_veic.motorista_id, p_tipo_carga_id,
    p_operacao, p_inicio,
    case when v_u.aprovacao_automatica then 'confirmado'::status_agendamento_t
         else 'solicitado'::status_agendamento_t end,
    v_forn.nome, p_qtd_paletes, v_veic.placa, v_veic.motorista_nome,
    v_veic.motorista_whatsapp, left(p_observacao, 500), 'link')
  returning id, codigo into v_id, v_codigo;

  perform inserir_notas(v_id, v_forn.empresa_id, v_forn.id, p_notas);
  return v_codigo;
end $$;

-- Fornecedor cancela o próprio agendamento (antes do horário)
create or replace function cancelar_agendamento_fornecedor(p_agendamento uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_ag agendamentos;
begin
  select * into v_ag from agendamentos
   where id = p_agendamento and fornecedor_id = meu_fornecedor() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.status::text not in ('solicitado', 'confirmado') then
    raise exception 'Este agendamento não pode mais ser cancelado.';
  end if;
  if v_ag.inicio <= now() then
    raise exception 'O horário já começou. Fale com o armazém.';
  end if;
  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos set status = 'cancelado', motivo_recusa = 'Cancelado pelo fornecedor' where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
end $$;

-- Fornecedor remarca o próprio agendamento (novo horário e, se quiser, nova quantidade de paletes)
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
  if (p_inicio at time zone v_u.fuso_horario)::date > current_date + 90 then
    raise exception 'Escolha uma data em até 90 dias.';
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

revoke execute on function cancelar_agendamento_fornecedor(uuid) from public, anon;
revoke execute on function remarcar_agendamento_fornecedor(uuid, timestamptz, int) from public, anon;
grant  execute on function cancelar_agendamento_fornecedor(uuid) to authenticated;
grant  execute on function remarcar_agendamento_fornecedor(uuid, timestamptz, int) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Check-in só perto do horário (até 24 h antes ou depois)
-- ---------------------------------------------------------------------
create or replace function fazer_checkin(
  p_agendamento uuid, p_placa text default null, p_motorista_nome text default null, p_transportadora text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_placa  text := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_mot    text := nullif(left(trim(coalesce(p_motorista_nome, '')), 120), '');
  v_transp text := nullif(left(trim(coalesce(p_transportadora, '')), 120), '');
  v_sem_aprovacao boolean;
begin
  if not sou('{portaria,admin}') then
    raise exception 'Sem permissão: o check-in é feito pela portaria.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.status::text not in ('solicitado', 'confirmado') then
    raise exception 'Este caminhão já fez check-in.';
  end if;
  if v_ag.inicio > now() + interval '24 hours' or v_ag.inicio < now() - interval '24 hours' then
    raise exception 'Este agendamento é para %. O check-in só é aceito até 24 h antes ou depois do horário.',
      to_char(v_ag.inicio at time zone (select fuso_horario from unidades where id = v_ag.unidade_id), 'DD/MM "às" HH24:MI');
  end if;
  if v_placa is not null and v_placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then
    raise exception 'Placa inválida. Use o formato ABC1234 ou ABC1D23.';
  end if;
  if v_ag.placa is null and v_placa is null then
    raise exception 'Informe a placa do veículo.';
  end if;
  if v_ag.motorista_nome is null and v_mot is null then
    raise exception 'Informe o nome do motorista.';
  end if;
  if v_ag.transportadora_id is null and v_ag.transportadora_nome is null and v_transp is null then
    raise exception 'Informe a transportadora.';
  end if;

  v_sem_aprovacao := v_ag.status::text = 'solicitado';

  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos
     set status              = 'chegou',
         precisa_liberacao   = v_sem_aprovacao,
         placa               = coalesce(v_ag.placa, v_placa),
         motorista_nome      = coalesce(v_ag.motorista_nome, v_mot),
         transportadora_nome = case when v_ag.transportadora_id is null
                                    then coalesce(v_ag.transportadora_nome, v_transp)
                                    else v_ag.transportadora_nome end
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
  return v_sem_aprovacao;
end $$;

-- ---------------------------------------------------------------------
-- 10. Rotina automática: não comparecimento, pedidos vencidos e estadia
-- ---------------------------------------------------------------------
create or replace function rodar_rotina()
returns int language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid := minha_empresa();
  v_feitos  int := 0;
  v_n       int;
  r         record;
begin
  -- Chamado por um usuário: só a empresa dele, no máximo a cada 5 minutos.
  -- Chamado pelo agendador do banco (pg_cron, sem usuário): todas as empresas.
  if auth.uid() is not null then
    if v_empresa is null then
      return 0;
    end if;
    update unidades set rotina_em = now()
     where empresa_id = v_empresa and (rotina_em is null or rotina_em < now() - interval '5 minutes');
    if not found then
      return 0;
    end if;
  end if;

  perform set_config('agendadoca.sistema', '1', true);

  -- Confirmado que não chegou até o fim do horário + tolerância: não compareceu
  update agendamentos a set status = 'no_show'
    from unidades u
   where u.id = a.unidade_id
     and (v_empresa is null or a.empresa_id = v_empresa)
     and a.status::text = 'confirmado'
     and a.fim + make_interval(mins => u.tolerancia_no_show_min) < now();
  get diagnostics v_n = row_count; v_feitos := v_feitos + v_n;

  -- Pedido que ninguém aprovou e cujo horário passou: vence
  update agendamentos a set status = 'cancelado', motivo_recusa = 'Expirou sem aprovação'
   where (v_empresa is null or a.empresa_id = v_empresa)
     and a.status::text = 'solicitado'
     and a.inicio < now();
  get diagnostics v_n = row_count; v_feitos := v_feitos + v_n;

  -- Estadia: veículo no armazém além do limite de espera (registra uma vez no histórico)
  for r in
    select a.id, a.empresa_id, a.chegou_em, u.limite_espera_min
      from agendamentos a join unidades u on u.id = a.unidade_id
     where (v_empresa is null or a.empresa_id = v_empresa)
       and a.status::text in ('chegou', 'em_doca', 'liberado')
       and a.chegou_em < now() - make_interval(mins => u.limite_espera_min)
       and not exists (select 1 from eventos_agendamento e
                        where e.agendamento_id = a.id and e.tipo::text = 'estadia_excedida')
  loop
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, detalhe)
    values (r.empresa_id, r.id, 'estadia_excedida'::text::evento_t,
            jsonb_build_object('limite_min', r.limite_espera_min, 'chegou_em', r.chegou_em));
    v_feitos := v_feitos + 1;
  end loop;

  perform set_config('agendadoca.sistema', '', true);
  return v_feitos;
end $$;
revoke execute on function rodar_rotina() from public, anon;
grant  execute on function rodar_rotina() to authenticated;

-- Agenda a rotina a cada 10 minutos quando o pg_cron estiver disponível (Supabase: Database > Extensions)
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.unschedule(jobid) from cron.job where jobname = 'agendadoca_rotina';
      perform cron.schedule('agendadoca_rotina', '*/10 * * * *', 'select public.rodar_rotina()');
    exception when others then
      raise notice 'pg_cron indisponível (%). A rotina roda quando alguém abre o painel.', sqlerrm;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 11. Nota fiscal: confere a chave e aponta divergências
-- ---------------------------------------------------------------------
alter table notas_fiscais add column if not exists alertas text[] not null default '{}';

create or replace function chave_nfe_valida(p_chave text)
returns boolean language sql immutable as $$
  select p_chave ~ '^[0-9]{44}$' and (
    with d as (
      select sum(substr(p_chave, i, 1)::int * (2 + (43 - i) % 8)) as soma
        from generate_series(1, 43) i
    )
    select case when soma % 11 < 2 then 0 else 11 - soma % 11 end = substr(p_chave, 44, 1)::int from d)
$$;

create or replace function inserir_notas(p_agendamento uuid, p_empresa uuid, p_fornecedor uuid, p_notas jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_prefixo text := p_empresa::text || '/' || p_fornecedor::text || '/';
  v_cnpj_forn text := (select cnpj from fornecedores where id = p_fornecedor);
  v_cnpj_emp  text := (select so_digitos(cnpj) from empresas where id = p_empresa);
begin
  if jsonb_typeof(coalesce(p_notas, '[]')) <> 'array' then
    raise exception 'Notas inválidas.';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_notas, '[]')) n
              where coalesce(n->>'arquivo_path', '') <> ''
                and left(n->>'arquivo_path', length(v_prefixo)) <> v_prefixo) then
    raise exception 'Arquivo de nota inválido.';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_notas, '[]')) n
              where coalesce(n->>'chave', '') ~ '^[0-9]{44}$' and not chave_nfe_valida(n->>'chave')) then
    raise exception 'Chave de acesso da nota inválida (dígito verificador não confere).';
  end if;

  insert into notas_fiscais (
    empresa_id, agendamento_id, fornecedor_id, numero, serie, chave, emitente_nome, emitente_cnpj,
    destinatario_nome, destinatario_doc, data_emissao, valor_total, peso_bruto_kg, peso_liquido_kg,
    volumes, especie, pedidos, itens, arquivo_path, arquivo_tipo, arquivo_nome, alertas)
  select p_empresa, p_agendamento, p_fornecedor,
         left(nullif(trim(n.numero), ''), 20), left(nullif(trim(n.serie), ''), 5),
         case when n.chave ~ '^[0-9]{44}$' then n.chave end,
         left(n.emitente_nome, 120),
         -- o CNPJ do emitente vem da própria chave quando houver
         case when n.chave ~ '^[0-9]{44}$' then substr(n.chave, 7, 14) else left(n.emitente_cnpj, 20) end,
         left(n.destinatario_nome, 120), left(n.destinatario_doc, 20),
         n.data_emissao, n.valor_total, n.peso_bruto_kg, n.peso_liquido_kg,
         n.volumes, left(n.especie, 40),
         coalesce((select array_agg(left(trim(p), 60)) from unnest(n.pedidos[1:20]) p where trim(p) <> ''), '{}'),
         case when jsonb_typeof(n.itens) = 'array' and jsonb_array_length(n.itens) <= 500 then n.itens else '[]' end,
         nullif(n.arquivo_path, ''),
         case when n.arquivo_tipo in ('xml', 'pdf') then n.arquivo_tipo end,
         left(n.arquivo_nome, 200),
         array_remove(array[
           case when n.chave ~ '^[0-9]{44}$' and v_cnpj_forn is not null
                     and substr(n.chave, 7, 8) <> left(v_cnpj_forn, 8)
                then 'Emitente da nota (CNPJ ' || substr(n.chave, 7, 14) || ') diferente do fornecedor' end,
           case when v_cnpj_emp is not null and length(v_cnpj_emp) = 14
                     and coalesce(so_digitos(n.destinatario_doc), '') <> ''
                     and left(so_digitos(n.destinatario_doc), 8) <> left(v_cnpj_emp, 8)
                then 'Destinatário da nota diferente do armazém' end,
           (select 'Nota já usada no agendamento ' || a.codigo
              from notas_fiscais o join agendamentos a on a.id = o.agendamento_id
             where o.empresa_id = p_empresa and o.chave = n.chave and o.agendamento_id <> p_agendamento
               and a.status::text not in ('cancelado', 'recusado')
             limit 1)
         ], null)
    from jsonb_to_recordset(coalesce(p_notas, '[]')) as n(
           numero text, serie text, chave text, emitente_nome text, emitente_cnpj text,
           destinatario_nome text, destinatario_doc text, data_emissao timestamptz,
           valor_total numeric, peso_bruto_kg numeric, peso_liquido_kg numeric,
           volumes int, especie text, pedidos text[], itens jsonb, arquivo_path text, arquivo_tipo text, arquivo_nome text)
  on conflict do nothing;

  if (select count(*) from notas_fiscais where agendamento_id = p_agendamento) > 30 then
    raise exception 'No máximo 30 notas por agendamento.';
  end if;

  update agendamentos a
     set nota_fiscal = (select left(string_agg(distinct n.numero, ', '), 200)
                          from notas_fiscais n where n.agendamento_id = a.id and n.numero is not null)
   where a.id = p_agendamento;
end $$;
revoke execute on function inserir_notas(uuid, uuid, uuid, jsonb) from public, anon, authenticated;

create index if not exists notas_fiscais_empresa_chave_idx on notas_fiscais (empresa_id, chave) where chave is not null;

-- ---------------------------------------------------------------------
-- 12. Desempenho: funções das políticas avaliadas uma vez por consulta
-- ---------------------------------------------------------------------
create index if not exists agendamentos_empresa_inicio_idx on agendamentos (empresa_id, inicio);
create index if not exists agendamentos_chegou_idx on agendamentos (unidade_id, chegou_em)
  where status in ('chegou', 'em_doca', 'liberado');
create index if not exists entradas_empresa_entrada_idx on entradas (empresa_id, entrada_em);
create index if not exists transportadoras_fornecedor_idx on transportadoras (fornecedor_id);
create index if not exists fornecedores_planejador_idx on fornecedores (planejador_id);

-- agendamentos
drop policy if exists equipe_le on agendamentos;
create policy equipe_le on agendamentos for select to authenticated
  using (empresa_id = (select minha_empresa())
         and (not (select sou('{planejador}'))
              or criado_por = (select auth.uid())
              or fornecedor_id in (select f.id from fornecedores f where f.planejador_id = (select auth.uid()))));
drop policy if exists equipe_altera on agendamentos;
create policy equipe_altera on agendamentos for update to authenticated
  using (empresa_id = (select minha_empresa()) and (select sou('{admin,operador,portaria}')))
  with check (empresa_id = (select minha_empresa()));
drop policy if exists fornecedor_ve_os_seus on agendamentos;
create policy fornecedor_ve_os_seus on agendamentos for select to authenticated
  using (fornecedor_id = (select meu_fornecedor()));

-- eventos, notas e notificações seguem o agendamento
drop policy if exists equipe_le on eventos_agendamento;
create policy equipe_le on eventos_agendamento for select to authenticated
  using (empresa_id = (select minha_empresa())
         and (not (select sou('{planejador}'))
              or exists (select 1 from agendamentos a where a.id = eventos_agendamento.agendamento_id)));
drop policy if exists equipe_le on notas_fiscais;
create policy equipe_le on notas_fiscais for select to authenticated
  using (empresa_id = (select minha_empresa())
         and (not (select sou('{planejador}'))
              or exists (select 1 from agendamentos a where a.id = notas_fiscais.agendamento_id)));
drop policy if exists fornecedor_ve_as_suas on notas_fiscais;
create policy fornecedor_ve_as_suas on notas_fiscais for select to authenticated
  using (fornecedor_id = (select meu_fornecedor()));
drop policy if exists equipe_le on notificacoes;
create policy equipe_le on notificacoes for select to authenticated
  using (empresa_id = (select minha_empresa())
         and (not (select sou('{planejador}'))
              or exists (select 1 from agendamentos a where a.id = notificacoes.agendamento_id)));

-- fornecedores, transportadoras e motoristas
drop policy if exists equipe_le on fornecedores;
create policy equipe_le on fornecedores for select to authenticated
  using (empresa_id = (select minha_empresa())
         and (not (select sou('{planejador}')) or planejador_id = (select auth.uid())));
drop policy if exists fornecedor_proprio on fornecedores;
create policy fornecedor_proprio on fornecedores for select to authenticated
  using (id = (select meu_fornecedor()));

drop policy if exists equipe_le on transportadoras;
create policy equipe_le on transportadoras for select to authenticated
  using (empresa_id = (select minha_empresa())
         and (not (select sou('{planejador}'))
              or fornecedor_id in (select f.id from fornecedores f where f.planejador_id = (select auth.uid()))));
drop policy if exists equipe_altera on transportadoras;
create policy equipe_altera on transportadoras for all to authenticated
  using (empresa_id = (select minha_empresa()) and (select sou('{admin}')))
  with check (empresa_id = (select minha_empresa()) and (select sou('{admin}')));
drop policy if exists fornecedor_proprio on transportadoras;
create policy fornecedor_proprio on transportadoras for all to authenticated
  using (fornecedor_id = (select meu_fornecedor()))
  with check (fornecedor_id = (select meu_fornecedor()) and empresa_id = (select empresa_do_fornecedor()));

drop policy if exists equipe_le on motoristas;
create policy equipe_le on motoristas for select to authenticated
  using (empresa_id = (select minha_empresa())
         and (not (select sou('{planejador}'))
              or exists (select 1 from transportadoras t where t.id = motoristas.transportadora_id)));
drop policy if exists equipe_altera on motoristas;
create policy equipe_altera on motoristas for all to authenticated
  using (empresa_id = (select minha_empresa()) and (select sou('{admin}')))
  with check (empresa_id = (select minha_empresa()) and (select sou('{admin}')));
drop policy if exists fornecedor_proprio on motoristas;
create policy fornecedor_proprio on motoristas for all to authenticated
  using (exists (select 1 from transportadoras t
                  where t.id = motoristas.transportadora_id and t.fornecedor_id = (select meu_fornecedor())))
  with check (empresa_id = (select empresa_do_fornecedor())
              and exists (select 1 from transportadoras t
                           where t.id = motoristas.transportadora_id and t.fornecedor_id = (select meu_fornecedor())));

-- entradas da portaria
drop policy if exists equipe_le on entradas;
create policy equipe_le on entradas for select to authenticated
  using (empresa_id = (select minha_empresa()) and not (select sou('{planejador}')));
drop policy if exists equipe_registra on entradas;
create policy equipe_registra on entradas for insert to authenticated
  with check (empresa_id = (select minha_empresa()) and (select sou('{admin,portaria}')));

-- tabelas simples da equipe
drop policy if exists equipe_le on docas;
create policy equipe_le on docas for select to authenticated using (empresa_id = (select minha_empresa()));
drop policy if exists equipe_le on unidades;
create policy equipe_le on unidades for select to authenticated using (empresa_id = (select minha_empresa()));
drop policy if exists equipe_le on tipos_carga;
create policy equipe_le on tipos_carga for select to authenticated using (empresa_id = (select minha_empresa()));
drop policy if exists equipe_le on bloqueios;
create policy equipe_le on bloqueios for select to authenticated using (empresa_id = (select minha_empresa()));
drop policy if exists equipe_le on janelas_unidade;
create policy equipe_le on janelas_unidade for select to authenticated using (empresa_id = (select minha_empresa()));
drop policy if exists equipe_le on usuarios;
create policy equipe_le on usuarios for select to authenticated using (empresa_id = (select minha_empresa()));

-- Dados públicos do link: inclui se o pedido entra confirmado
create or replace function unidade_publica(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'nome', u.nome,
           'antecedencia_min_h', u.antecedencia_min_h,
           'aprovacao_automatica', u.aprovacao_automatica,
           'aviso_chegada', case when u.aviso_chegada_ativo then nullif(trim(u.aviso_chegada), '') end,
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

commit;
