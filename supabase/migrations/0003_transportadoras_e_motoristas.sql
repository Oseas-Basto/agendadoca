-- =====================================================================
-- AgendaDoca · 0003
-- Transportadoras e motoristas cadastrados pelo próprio link público:
-- na primeira vez a pessoa cadastra; nas próximas só escolhe na lista
-- e digita a placa.
--
-- Privacidade: as funções públicas devolvem só nomes (e os 4 últimos
-- dígitos do WhatsApp do motorista). CNPJ e telefones nunca saem do banco.
-- =====================================================================

alter table transportadoras add column if not exists ativa     boolean     not null default true;
alter table transportadoras add column if not exists criado_em timestamptz not null default now();

create table if not exists motoristas (
  id                 uuid primary key default gen_random_uuid(),
  empresa_id         uuid not null references empresas (id) on delete cascade,
  transportadora_id  uuid not null references transportadoras (id) on delete cascade,
  nome               text not null check (length(trim(nome)) between 2 and 80),
  whatsapp           text not null check (whatsapp ~ '^[0-9]{10,13}$'),
  ativo              boolean not null default true,
  criado_em          timestamptz not null default now(),
  unique (transportadora_id, whatsapp)
);
create index if not exists motoristas_transportadora_idx on motoristas (transportadora_id);

alter table motoristas enable row level security;
drop policy if exists empresa_propria on motoristas;
create policy empresa_propria on motoristas
  for all to authenticated using (empresa_id = minha_empresa()) with check (empresa_id = minha_empresa());

alter table agendamentos add column if not exists motorista_id uuid references motoristas (id) on delete set null;

-- ---------------------------------------------------------------------
-- Funções auxiliares
-- ---------------------------------------------------------------------
create or replace function so_digitos(p text)
returns text language sql immutable as $$ select regexp_replace(coalesce(p, ''), '\D', '', 'g') $$;

-- ---------------------------------------------------------------------
-- Listas para o link público (só nomes)
-- ---------------------------------------------------------------------
create or replace function transportadoras_publicas(p_slug text)
returns table (id uuid, nome text, bloqueada boolean)
language sql stable security definer set search_path = public as $$
  select t.id, t.nome, t.bloqueada
    from transportadoras t
    join unidades u on u.empresa_id = t.empresa_id
   where u.slug_publico = p_slug and t.ativa
   order by lower(t.nome)
$$;

create or replace function motoristas_publicos(p_slug text, p_transportadora_id uuid)
returns table (id uuid, nome text, whatsapp_final text)
language sql stable security definer set search_path = public as $$
  select m.id, m.nome, right(m.whatsapp, 4)
    from motoristas m
    join transportadoras t on t.id = m.transportadora_id
    join unidades u on u.empresa_id = t.empresa_id
   where u.slug_publico = p_slug
     and m.transportadora_id = p_transportadora_id
     and m.ativo
   order by lower(m.nome)
$$;

-- ---------------------------------------------------------------------
-- Cadastros feitos pelo link público
-- ---------------------------------------------------------------------

-- Devolve o id da transportadora; se o CNPJ já existe, reaproveita o cadastro.
create or replace function cadastrar_transportadora(
  p_slug      text,
  p_nome      text,
  p_cnpj      text,
  p_whatsapp  text default null
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_cnpj    text := so_digitos(p_cnpj);
  v_id      uuid;
begin
  select empresa_id into v_empresa from unidades where slug_publico = p_slug;
  if v_empresa is null then
    raise exception 'Link de agendamento não encontrado';
  end if;
  if length(trim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o nome da transportadora.';
  end if;
  if length(v_cnpj) <> 14 then
    raise exception 'CNPJ precisa ter 14 números.';
  end if;

  select id into v_id from transportadoras where empresa_id = v_empresa and cnpj = v_cnpj;
  if v_id is not null then
    update transportadoras set ativa = true where id = v_id and not ativa;
    return v_id;
  end if;

  insert into transportadoras (empresa_id, nome, cnpj, whatsapp)
  values (v_empresa, trim(p_nome), v_cnpj, nullif(so_digitos(p_whatsapp), ''))
  returning id into v_id;
  return v_id;
end $$;

-- Devolve o id do motorista; se o WhatsApp já está na transportadora, reaproveita.
create or replace function cadastrar_motorista(
  p_slug               text,
  p_transportadora_id  uuid,
  p_nome               text,
  p_whatsapp           text
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid;
  v_zap     text := so_digitos(p_whatsapp);
  v_id      uuid;
begin
  select t.empresa_id into v_empresa
    from transportadoras t
    join unidades u on u.empresa_id = t.empresa_id
   where u.slug_publico = p_slug and t.id = p_transportadora_id and t.ativa;
  if v_empresa is null then
    raise exception 'Transportadora não encontrada.';
  end if;
  if length(trim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o nome do motorista.';
  end if;
  if length(v_zap) < 10 or length(v_zap) > 13 then
    raise exception 'Informe o WhatsApp do motorista com DDD.';
  end if;

  select id into v_id from motoristas where transportadora_id = p_transportadora_id and whatsapp = v_zap;
  if v_id is not null then
    -- Reaproveita sem renomear: pelo link público ninguém altera um cadastro existente.
    update motoristas set ativo = true where id = v_id and not ativo;
    return v_id;
  end if;

  insert into motoristas (empresa_id, transportadora_id, nome, whatsapp)
  values (v_empresa, p_transportadora_id, trim(p_nome), v_zap)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Agendamento pelo link: agora recebe transportadora e motorista por id
-- ---------------------------------------------------------------------
drop function if exists solicitar_agendamento(text, operacao_t, uuid, timestamptz, text, text, text,
                                              text, text, text, text, int, text);

create or replace function solicitar_agendamento(
  p_slug               text,
  p_operacao           operacao_t,
  p_tipo_carga_id      uuid,
  p_inicio             timestamptz,
  p_transportadora_id  uuid,
  p_motorista_id       uuid,
  p_placa              text,
  p_fornecedor         text default null,
  p_nota_fiscal        text default null,
  p_qtd_paletes        int  default null,
  p_observacao         text default null
)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_u       unidades;
  v_transp  transportadoras;
  v_mot     motoristas;
  v_placa   text := upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_doca    uuid;
  v_codigo  text;
begin
  select * into v_u from unidades where slug_publico = p_slug;
  if not found then
    raise exception 'Link de agendamento não encontrado';
  end if;

  select * into v_transp from transportadoras
   where id = p_transportadora_id and empresa_id = v_u.empresa_id and ativa;
  if not found then
    raise exception 'Transportadora não encontrada.';
  end if;
  if v_transp.bloqueada then
    raise exception 'Transportadora bloqueada por faltas. Fale com o armazém.';
  end if;

  select * into v_mot from motoristas
   where id = p_motorista_id and transportadora_id = v_transp.id and ativo;
  if not found then
    raise exception 'Motorista não encontrado nessa transportadora.';
  end if;

  if v_placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then
    raise exception 'Placa inválida. Use o formato ABC1234 ou ABC1D23.';
  end if;

  select h.doca_id into v_doca
    from horarios_livres(p_slug, (p_inicio at time zone v_u.fuso_horario)::date, p_tipo_carga_id, p_operacao) h
   where h.inicio = p_inicio
   limit 1;
  if v_doca is null then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  begin
    insert into agendamentos (
      empresa_id, unidade_id, doca_id, transportadora_id, motorista_id, tipo_carga_id, operacao, inicio,
      status, fornecedor, nota_fiscal, qtd_paletes, placa, motorista_nome, motorista_whatsapp,
      observacao, origem)
    values (
      v_u.empresa_id, v_u.id, v_doca, v_transp.id, v_mot.id, p_tipo_carga_id, p_operacao, p_inicio,
      case when v_u.aprovacao_automatica then 'confirmado'::status_agendamento_t
           else 'solicitado'::status_agendamento_t end,
      p_fornecedor, p_nota_fiscal, p_qtd_paletes, v_placa, v_mot.nome, v_mot.whatsapp,
      p_observacao, 'link')
    returning codigo into v_codigo;
  exception when exclusion_violation then
    raise exception 'Alguém acabou de reservar esse horário. Escolha outro.';
  end;

  return v_codigo;
end $$;

grant execute on function transportadoras_publicas(text)                   to anon, authenticated;
grant execute on function motoristas_publicos(text, uuid)                  to anon, authenticated;
grant execute on function cadastrar_transportadora(text, text, text, text) to anon, authenticated;
grant execute on function cadastrar_motorista(text, uuid, text, text)      to anon, authenticated;
grant execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, uuid, text,
                                                text, text, int, text)    to anon, authenticated;
