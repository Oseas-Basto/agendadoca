-- =====================================================================
-- AgendaDoca · schema inicial do MVP
-- Alvo: Supabase (PostgreSQL 15+). Rode como migration.
-- Multiempresa: toda tabela de negócio tem empresa_id e RLS por empresa.
-- =====================================================================

create extension if not exists btree_gist;   -- necessário para a regra "sem choque de horário"
create extension if not exists pgcrypto;     -- gen_random_uuid()

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type plano_t              as enum ('free', 'pro');
create type papel_t              as enum ('admin', 'operador', 'portaria');
create type operacao_doca_t      as enum ('recebimento', 'expedicao', 'ambas');
create type operacao_t           as enum ('descarga', 'carga');
create type status_agendamento_t as enum ('solicitado', 'confirmado', 'recusado', 'cancelado',
                                          'chegou', 'em_doca', 'concluido', 'no_show');
create type origem_t             as enum ('link', 'painel');
create type evento_t             as enum ('criado', 'aprovado', 'recusado', 'cancelado', 'chegou',
                                          'em_doca', 'concluido', 'no_show');
create type canal_t              as enum ('whatsapp', 'email');
create type notif_status_t       as enum ('pendente', 'enviada', 'falhou');

-- ---------------------------------------------------------------------
-- Conta e acesso
-- ---------------------------------------------------------------------
create table empresas (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null,
  cnpj        text unique,
  plano       plano_t not null default 'free',
  criado_em   timestamptz not null default now()
);

-- id = usuário do Supabase Auth
create table usuarios (
  id          uuid primary key references auth.users (id) on delete cascade,
  empresa_id  uuid not null references empresas (id) on delete cascade,
  nome        text not null,
  email       text not null unique,
  papel       papel_t not null default 'operador',
  ativo       boolean not null default true
);

create table unidades (
  id                    uuid primary key default gen_random_uuid(),
  empresa_id            uuid not null references empresas (id) on delete cascade,
  nome                  text not null,
  endereco              text,
  fuso_horario          text not null default 'America/Sao_Paulo',
  slug_publico          text not null unique check (slug_publico ~ '^[a-z0-9-]{3,60}$'),
  antecedencia_min_h    int  not null default 12 check (antecedencia_min_h >= 0),
  limite_faltas         int  not null default 3  check (limite_faltas > 0),
  aprovacao_automatica  boolean not null default false,
  criado_em             timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Estrutura do armazém
-- ---------------------------------------------------------------------
create table docas (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas (id) on delete cascade,
  unidade_id  uuid not null references unidades (id) on delete cascade,
  nome        text not null,
  operacao    operacao_doca_t not null default 'ambas',
  ativa       boolean not null default true,
  unique (unidade_id, nome)
);

create table janelas_funcionamento (
  id                  uuid primary key default gen_random_uuid(),
  empresa_id          uuid not null references empresas (id) on delete cascade,
  doca_id             uuid not null references docas (id) on delete cascade,
  dia_semana          smallint not null check (dia_semana between 0 and 6),  -- 0 = domingo
  hora_inicio         time not null,
  hora_fim            time not null,
  intervalo_slot_min  int  not null default 30 check (intervalo_slot_min between 5 and 240),
  check (hora_fim > hora_inicio)
);

-- doca_id nulo = bloqueia todas as docas da unidade (ex.: feriado)
create table bloqueios (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas (id) on delete cascade,
  unidade_id  uuid not null references unidades (id) on delete cascade,
  doca_id     uuid references docas (id) on delete cascade,
  inicio      timestamptz not null,
  fim         timestamptz not null,
  motivo      text,
  check (fim > inicio)
);

create table tipos_carga (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   uuid not null references empresas (id) on delete cascade,
  unidade_id   uuid not null references unidades (id) on delete cascade,
  nome         text not null,
  duracao_min  int  not null check (duracao_min between 5 and 720),
  ativo        boolean not null default true
);

-- ---------------------------------------------------------------------
-- Parceiros
-- ---------------------------------------------------------------------
create table transportadoras (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas (id) on delete cascade,
  nome        text not null,
  cnpj        text,
  whatsapp    text,
  faltas      int not null default 0,
  bloqueada   boolean not null default false,
  unique (empresa_id, cnpj)
);

-- ---------------------------------------------------------------------
-- Operação (núcleo)
-- ---------------------------------------------------------------------
create sequence agendamento_codigo_seq start 1000;

create table agendamentos (
  id                  uuid primary key default gen_random_uuid(),
  codigo              text not null unique default ('AG-' || nextval('agendamento_codigo_seq')),
  empresa_id          uuid not null references empresas (id) on delete cascade,
  unidade_id          uuid not null references unidades (id) on delete cascade,
  doca_id             uuid not null references docas (id),
  transportadora_id   uuid references transportadoras (id),
  tipo_carga_id       uuid not null references tipos_carga (id),
  operacao            operacao_t not null,
  inicio              timestamptz not null,
  fim                 timestamptz not null,               -- preenchido pelo trigger
  periodo             tstzrange generated always as (tstzrange(inicio, fim, '[)')) stored,
  status              status_agendamento_t not null default 'solicitado',
  fornecedor          text,
  nota_fiscal         text,
  qtd_paletes         int check (qtd_paletes is null or qtd_paletes >= 0),
  placa               text,
  motorista_nome      text,
  motorista_whatsapp  text,
  observacao          text,
  origem              origem_t not null default 'painel',
  criado_em           timestamptz not null default now(),
  check (fim > inicio),

  -- Regra 1: dois agendamentos ativos nunca se sobrepõem na mesma doca
  constraint agendamentos_sem_choque exclude using gist (
    doca_id with =,
    periodo with &&
  ) where (status in ('solicitado', 'confirmado', 'chegou', 'em_doca'))
);

create index agendamentos_unidade_inicio_idx on agendamentos (unidade_id, inicio);
create index agendamentos_empresa_status_idx on agendamentos (empresa_id, status);

create table eventos_agendamento (
  id              uuid primary key default gen_random_uuid(),
  empresa_id      uuid not null references empresas (id) on delete cascade,
  agendamento_id  uuid not null references agendamentos (id) on delete cascade,
  tipo            evento_t not null,
  usuario_id      uuid references usuarios (id) on delete set null,   -- nulo = transportadora/sistema
  ocorrido_em     timestamptz not null default now(),
  detalhe         jsonb not null default '{}'
);
create index eventos_agendamento_idx on eventos_agendamento (agendamento_id, ocorrido_em);

create table notificacoes (
  id              uuid primary key default gen_random_uuid(),
  empresa_id      uuid not null references empresas (id) on delete cascade,
  agendamento_id  uuid not null references agendamentos (id) on delete cascade,
  canal           canal_t not null default 'whatsapp',
  destino         text not null,
  template        text not null,
  status          notif_status_t not null default 'pendente',
  tentativas      int not null default 0,
  enviada_em      timestamptz,
  criado_em       timestamptz not null default now()
);
create index notificacoes_pendentes_idx on notificacoes (criado_em) where status = 'pendente';

-- =====================================================================
-- Regras de negócio (triggers)
-- =====================================================================

-- Regra 2: fim = início + duração do tipo de carga
create or replace function trg_agendamento_calcula_fim()
returns trigger language plpgsql as $$
declare v_dur int;
begin
  if tg_op = 'INSERT' or new.inicio is distinct from old.inicio
     or new.tipo_carga_id is distinct from old.tipo_carga_id or new.fim is null then
    select duracao_min into v_dur from tipos_carga where id = new.tipo_carga_id;
    if v_dur is null then
      raise exception 'Tipo de carga inválido';
    end if;
    new.fim := new.inicio + make_interval(mins => v_dur);
  end if;
  return new;
end $$;

create trigger agendamento_calcula_fim
  before insert or update on agendamentos
  for each row execute function trg_agendamento_calcula_fim();

-- Só deixa o status andar pelos caminhos válidos do ciclo de vida
create or replace function trg_agendamento_valida_status()
returns trigger language plpgsql as $$
begin
  if new.status = old.status then
    return new;
  end if;
  if not (
       (old.status = 'solicitado' and new.status in ('confirmado', 'recusado', 'cancelado'))
    or (old.status = 'confirmado' and new.status in ('chegou', 'cancelado', 'no_show'))
    or (old.status = 'chegou'     and new.status in ('em_doca', 'cancelado'))
    or (old.status = 'em_doca'    and new.status = 'concluido')
  ) then
    raise exception 'Mudança de status inválida: % -> %', old.status, new.status;
  end if;
  return new;
end $$;

create trigger agendamento_valida_status
  before update of status on agendamentos
  for each row execute function trg_agendamento_valida_status();

-- Regra 3 e 4: todo status vira evento; no_show conta falta; confirmação/recusa gera aviso
create or replace function trg_agendamento_pos_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_evento  evento_t;
  v_usuario uuid := (select id from usuarios where id = auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, 'criado', v_usuario, jsonb_build_object('origem', new.origem));
  end if;

  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  v_evento := case new.status
    when 'confirmado' then 'aprovado'
    when 'recusado'   then 'recusado'
    when 'cancelado'  then 'cancelado'
    when 'chegou'     then 'chegou'
    when 'em_doca'    then 'em_doca'
    when 'concluido'  then 'concluido'
    when 'no_show'    then 'no_show'
    else null
  end;

  if v_evento is not null then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id)
    values (new.empresa_id, new.id, v_evento, v_usuario);
  end if;

  if new.status = 'no_show' and new.transportadora_id is not null then
    update transportadoras t
       set faltas    = t.faltas + 1,
           bloqueada = (t.faltas + 1) >= u.limite_faltas
      from unidades u
     where t.id = new.transportadora_id and u.id = new.unidade_id;
  end if;

  if new.status in ('confirmado', 'recusado') and new.motorista_whatsapp is not null then
    insert into notificacoes (empresa_id, agendamento_id, canal, destino, template)
    values (new.empresa_id, new.id, 'whatsapp', new.motorista_whatsapp,
            case new.status when 'confirmado' then 'agendamento_confirmado' else 'agendamento_recusado' end);
  end if;

  return new;
end $$;

create trigger agendamento_pos_status
  after insert or update of status on agendamentos
  for each row execute function trg_agendamento_pos_status();

-- =====================================================================
-- Link público (sem login): só estas duas funções ficam abertas
-- =====================================================================

-- Horários livres de um dia para um tipo de carga
create or replace function horarios_livres(
  p_slug           text,
  p_dia            date,
  p_tipo_carga_id  uuid,
  p_operacao       operacao_t
)
returns table (inicio timestamptz, fim timestamptz, doca_id uuid)
language sql stable security definer set search_path = public as $$
  with u as (
    select * from unidades where slug_publico = p_slug
  ),
  tc as (
    select t.duracao_min
      from tipos_carga t join u on t.unidade_id = u.id
     where t.id = p_tipo_carga_id and t.ativo
  ),
  candidatos as (
    select d.id                                                        as doca_id,
           (s.ts at time zone u.fuso_horario)                          as inicio,
           (s.ts at time zone u.fuso_horario)
             + make_interval(mins => tc.duracao_min)                   as fim,
           u.id                                                        as unidade_id,
           u.antecedencia_min_h
      from u
      cross join tc
      join docas d
        on d.unidade_id = u.id and d.ativa
       and (d.operacao = 'ambas'
            or d.operacao = case p_operacao when 'descarga' then 'recebimento'::operacao_doca_t
                                            else 'expedicao'::operacao_doca_t end)
      join janelas_funcionamento j
        on j.doca_id = d.id and j.dia_semana = extract(dow from p_dia)
      cross join lateral generate_series(
        p_dia + j.hora_inicio,
        p_dia + j.hora_fim - make_interval(mins => tc.duracao_min),
        make_interval(mins => j.intervalo_slot_min)
      ) as s(ts)
  )
  select distinct on (c.inicio) c.inicio, c.fim, c.doca_id
    from candidatos c
   where c.inicio >= now() + make_interval(hours => c.antecedencia_min_h)
     and not exists (
       select 1 from agendamentos a
        where a.doca_id = c.doca_id
          and a.status in ('solicitado', 'confirmado', 'chegou', 'em_doca')
          and a.periodo && tstzrange(c.inicio, c.fim, '[)'))
     and not exists (
       select 1 from bloqueios b
        where b.unidade_id = c.unidade_id
          and (b.doca_id = c.doca_id or b.doca_id is null)
          and tstzrange(b.inicio, b.fim, '[)') && tstzrange(c.inicio, c.fim, '[)'))
   order by c.inicio, c.doca_id;
$$;

-- Cria a solicitação; devolve o código que o motorista mostra na portaria
create or replace function solicitar_agendamento(
  p_slug                 text,
  p_operacao             operacao_t,
  p_tipo_carga_id        uuid,
  p_inicio               timestamptz,
  p_transportadora_nome  text,
  p_transportadora_cnpj  text,
  p_placa                text,
  p_motorista_nome       text,
  p_motorista_whatsapp   text,
  p_fornecedor           text default null,
  p_nota_fiscal          text default null,
  p_qtd_paletes          int  default null,
  p_observacao           text default null
)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_u       unidades;
  v_transp  transportadoras;
  v_doca    uuid;
  v_codigo  text;
begin
  select * into v_u from unidades where slug_publico = p_slug;
  if not found then
    raise exception 'Link de agendamento não encontrado';
  end if;

  -- acha ou cria a transportadora pelo CNPJ
  select * into v_transp from transportadoras
   where empresa_id = v_u.empresa_id and cnpj = p_transportadora_cnpj;
  if not found then
    insert into transportadoras (empresa_id, nome, cnpj, whatsapp)
    values (v_u.empresa_id, p_transportadora_nome, p_transportadora_cnpj, p_motorista_whatsapp)
    returning * into v_transp;
  end if;
  if v_transp.bloqueada then
    raise exception 'Transportadora bloqueada por faltas. Fale com o armazém.';
  end if;

  -- escolhe uma doca livre exatamente nesse horário
  select h.doca_id into v_doca
    from horarios_livres(p_slug, (p_inicio at time zone v_u.fuso_horario)::date, p_tipo_carga_id, p_operacao) h
   where h.inicio = p_inicio
   limit 1;
  if v_doca is null then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  begin
    insert into agendamentos (
      empresa_id, unidade_id, doca_id, transportadora_id, tipo_carga_id, operacao, inicio,
      status, fornecedor, nota_fiscal, qtd_paletes, placa, motorista_nome, motorista_whatsapp,
      observacao, origem)
    values (
      v_u.empresa_id, v_u.id, v_doca, v_transp.id, p_tipo_carga_id, p_operacao, p_inicio,
      case when v_u.aprovacao_automatica then 'confirmado'::status_agendamento_t
           else 'solicitado'::status_agendamento_t end,
      p_fornecedor, p_nota_fiscal, p_qtd_paletes, upper(p_placa), p_motorista_nome,
      p_motorista_whatsapp, p_observacao, 'link')
    returning codigo into v_codigo;
  exception when exclusion_violation then
    raise exception 'Alguém acabou de reservar esse horário. Escolha outro.';
  end;

  return v_codigo;
end $$;

-- =====================================================================
-- Segurança (RLS): cada usuário só enxerga a própria empresa
-- =====================================================================
create or replace function minha_empresa()
returns uuid language sql stable security definer set search_path = public as $$
  select empresa_id from usuarios where id = auth.uid() and ativo
$$;

alter table empresas              enable row level security;
alter table usuarios              enable row level security;
alter table unidades              enable row level security;
alter table docas                 enable row level security;
alter table janelas_funcionamento enable row level security;
alter table bloqueios             enable row level security;
alter table tipos_carga           enable row level security;
alter table transportadoras       enable row level security;
alter table agendamentos          enable row level security;
alter table eventos_agendamento   enable row level security;
alter table notificacoes          enable row level security;

create policy empresa_propria on empresas
  for all to authenticated using (id = minha_empresa()) with check (id = minha_empresa());

do $$
declare t text;
begin
  foreach t in array array['usuarios', 'unidades', 'docas', 'janelas_funcionamento', 'bloqueios',
                           'tipos_carga', 'transportadoras', 'agendamentos',
                           'eventos_agendamento', 'notificacoes']
  loop
    execute format(
      'create policy empresa_propria on %I for all to authenticated
         using (empresa_id = minha_empresa()) with check (empresa_id = minha_empresa())', t);
  end loop;
end $$;

-- Quem não está logado (anon) não lê nenhuma tabela (RLS acima) e só usa
-- as duas funções do link público.
revoke execute on function minha_empresa() from public, anon;
grant  execute on function minha_empresa() to authenticated;
grant  execute on function horarios_livres(text, date, uuid, operacao_t) to anon, authenticated;
grant  execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, text, text, text,
                                                 text, text, text, text, int, text) to anon, authenticated;
