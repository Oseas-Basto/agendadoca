-- =====================================================================
-- AgendaDoca · 0004 · Contas de fornecedor
-- O link de agendamento vira um portal: cada fornecedor cria a própria
-- conta (e-mail e senha), cadastra as próprias transportadoras e
-- motoristas e só vê o que é dele.
--
-- Rode depois do 0003.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Fornecedores e seus usuários
-- ---------------------------------------------------------------------
create table if not exists fornecedores (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas (id) on delete cascade,  -- o armazém que recebe
  nome        text not null check (length(trim(nome)) between 2 and 120),
  cnpj        text not null check (cnpj ~ '^[0-9]{14}$'),
  criado_em   timestamptz not null default now(),
  unique (empresa_id, cnpj)
);

create table if not exists usuarios_fornecedor (
  id             uuid primary key references auth.users (id) on delete cascade,
  fornecedor_id  uuid not null references fornecedores (id) on delete cascade,
  empresa_id     uuid not null references empresas (id) on delete cascade,
  nome           text not null,
  email          text not null,
  criado_em      timestamptz not null default now()
);

-- Fornecedor do usuário logado (null para a equipe do armazém ou anônimo)
create or replace function meu_fornecedor()
returns uuid language sql stable security definer set search_path = public as $$
  select fornecedor_id from usuarios_fornecedor where id = auth.uid()
$$;

-- Armazém (empresa) ao qual o fornecedor logado está ligado
create or replace function empresa_do_fornecedor()
returns uuid language sql stable security definer set search_path = public as $$
  select empresa_id from usuarios_fornecedor where id = auth.uid()
$$;

revoke execute on function meu_fornecedor() from public, anon;
revoke execute on function empresa_do_fornecedor() from public, anon;
grant execute on function meu_fornecedor() to authenticated;
grant execute on function empresa_do_fornecedor() to authenticated;

-- ---------------------------------------------------------------------
-- Transportadoras passam a pertencer a um fornecedor
-- (a mesma transportadora pode ser cadastrada por fornecedores diferentes)
-- ---------------------------------------------------------------------
alter table transportadoras add column if not exists fornecedor_id uuid references fornecedores (id) on delete cascade;
alter table transportadoras drop constraint if exists transportadoras_empresa_id_cnpj_key;
create unique index if not exists transportadoras_fornecedor_cnpj_key
  on transportadoras (empresa_id, fornecedor_id, cnpj) nulls not distinct;

alter table agendamentos add column if not exists fornecedor_id uuid references fornecedores (id) on delete set null;
create index if not exists agendamentos_fornecedor_idx on agendamentos (fornecedor_id, inicio);

-- Faltas e bloqueio só mudam pela equipe do armazém (ou pelas regras do banco)
create or replace function trg_transportadora_protege_bloqueio()
returns trigger language plpgsql as $$
begin
  -- Vale para quem acessa pelo app (anon/authenticated); o SQL Editor e as regras internas passam.
  if current_user in ('anon', 'authenticated') and minha_empresa() is null
     and (new.faltas is distinct from old.faltas or new.bloqueada is distinct from old.bloqueada) then
    raise exception 'Somente o armazém pode alterar faltas e bloqueio.';
  end if;
  return new;
end $$;

drop trigger if exists transportadora_protege_bloqueio on transportadoras;
create trigger transportadora_protege_bloqueio
  before update on transportadoras
  for each row execute function trg_transportadora_protege_bloqueio();

create or replace function trg_transportadora_insert_limpo()
returns trigger language plpgsql as $$
begin
  if current_user in ('anon', 'authenticated') and minha_empresa() is null then
    new.faltas := 0;
    new.bloqueada := false;
  end if;
  return new;
end $$;

drop trigger if exists transportadora_insert_limpo on transportadoras;
create trigger transportadora_insert_limpo
  before insert on transportadoras
  for each row execute function trg_transportadora_insert_limpo();

-- ---------------------------------------------------------------------
-- Segurança por linha para o fornecedor
-- (as políticas "empresa_propria" da equipe do armazém continuam valendo)
-- ---------------------------------------------------------------------
alter table fornecedores        enable row level security;
alter table usuarios_fornecedor enable row level security;

drop policy if exists empresa_propria on fornecedores;
create policy empresa_propria on fornecedores
  for all to authenticated using (empresa_id = minha_empresa()) with check (empresa_id = minha_empresa());
drop policy if exists fornecedor_proprio on fornecedores;
create policy fornecedor_proprio on fornecedores
  for select to authenticated using (id = meu_fornecedor());

drop policy if exists empresa_propria on usuarios_fornecedor;
create policy empresa_propria on usuarios_fornecedor
  for select to authenticated using (empresa_id = minha_empresa());
drop policy if exists usuario_proprio on usuarios_fornecedor;
create policy usuario_proprio on usuarios_fornecedor
  for select to authenticated using (id = auth.uid());

drop policy if exists fornecedor_proprio on transportadoras;
create policy fornecedor_proprio on transportadoras
  for all to authenticated
  using (fornecedor_id = meu_fornecedor())
  with check (fornecedor_id = meu_fornecedor() and empresa_id = empresa_do_fornecedor());

drop policy if exists fornecedor_proprio on motoristas;
create policy fornecedor_proprio on motoristas
  for all to authenticated
  using (exists (select 1 from transportadoras t
                  where t.id = motoristas.transportadora_id and t.fornecedor_id = meu_fornecedor()))
  with check (empresa_id = empresa_do_fornecedor()
              and exists (select 1 from transportadoras t
                           where t.id = motoristas.transportadora_id and t.fornecedor_id = meu_fornecedor()));

drop policy if exists fornecedor_ve_os_seus on agendamentos;
create policy fornecedor_ve_os_seus on agendamentos
  for select to authenticated using (fornecedor_id = meu_fornecedor());

-- Nomes de docas e tipos de carga do armazém, para a lista "Meus agendamentos"
drop policy if exists fornecedor_le on docas;
create policy fornecedor_le on docas
  for select to authenticated using (empresa_id = empresa_do_fornecedor());
drop policy if exists fornecedor_le on tipos_carga;
create policy fornecedor_le on tipos_carga
  for select to authenticated using (empresa_id = empresa_do_fornecedor());

-- ---------------------------------------------------------------------
-- O link público deixa de cadastrar e agendar sem login
-- ---------------------------------------------------------------------
drop function if exists transportadoras_publicas(text);
drop function if exists motoristas_publicos(text, uuid);
drop function if exists cadastrar_transportadora(text, text, text, text);
drop function if exists cadastrar_motorista(text, uuid, text, text);
drop function if exists solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, uuid, text,
                                              text, text, int, text);

-- ---------------------------------------------------------------------
-- Cadastro do fornecedor (chamado logo depois de criar a conta)
-- ---------------------------------------------------------------------
create or replace function registrar_fornecedor(
  p_slug          text,
  p_nome_empresa  text,
  p_cnpj          text,
  p_nome          text
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := auth.uid();
  v_email    text;
  v_empresa  uuid;
  v_cnpj     text := so_digitos(p_cnpj);
  v_existente usuarios_fornecedor;
  v_forn     uuid;
begin
  if v_uid is null then
    raise exception 'Entre na sua conta para concluir o cadastro.';
  end if;
  if exists (select 1 from usuarios where id = v_uid) then
    raise exception 'Esta conta é da equipe do armazém. Use outro e-mail para o fornecedor.';
  end if;

  select empresa_id into v_empresa from unidades where slug_publico = p_slug;
  if v_empresa is null then
    raise exception 'Link de agendamento não encontrado';
  end if;

  select * into v_existente from usuarios_fornecedor where id = v_uid;
  if found then
    if v_existente.empresa_id <> v_empresa then
      raise exception 'Esta conta já está ligada a outro armazém.';
    end if;
    return v_existente.fornecedor_id;   -- cadastro já concluído
  end if;

  if length(trim(coalesce(p_nome_empresa, ''))) < 2 then
    raise exception 'Informe o nome da sua empresa.';
  end if;
  if length(v_cnpj) <> 14 then
    raise exception 'CNPJ precisa ter 14 números.';
  end if;
  if length(trim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o seu nome.';
  end if;
  if exists (select 1 from fornecedores where empresa_id = v_empresa and cnpj = v_cnpj) then
    raise exception 'Este CNPJ já tem cadastro. Peça acesso a quem cadastrou a sua empresa.';
  end if;

  select email into v_email from auth.users where id = v_uid;

  insert into fornecedores (empresa_id, nome, cnpj)
  values (v_empresa, trim(p_nome_empresa), v_cnpj)
  returning id into v_forn;

  insert into usuarios_fornecedor (id, fornecedor_id, empresa_id, nome, email)
  values (v_uid, v_forn, v_empresa, trim(p_nome), coalesce(v_email, ''));

  return v_forn;
end $$;

-- Quem está logado neste link? (para o portal decidir o que mostrar)
create or replace function minha_conta_no_link(p_slug text)
returns table (tipo text, fornecedor_id uuid, fornecedor_nome text, empresa_id uuid, slug_proprio text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_empresa uuid;
  v_uf      usuarios_fornecedor;
begin
  select u.empresa_id into v_empresa from unidades u where u.slug_publico = p_slug;

  if v_uid is null then
    return query select 'anonimo'::text, null::uuid, null::text, v_empresa, null::text;
    return;
  end if;
  if exists (select 1 from usuarios where id = v_uid) then
    return query select 'equipe'::text, null::uuid, null::text, v_empresa, null::text;
    return;
  end if;

  select * into v_uf from usuarios_fornecedor where id = v_uid;
  if not found then
    return query select 'sem_cadastro'::text, null::uuid, null::text, v_empresa, null::text;
    return;
  end if;

  return query
    select case when v_uf.empresa_id = v_empresa then 'fornecedor' else 'outro_armazem' end,
           f.id, f.nome, f.empresa_id,
           (select u.slug_publico from unidades u where u.empresa_id = f.empresa_id order by u.criado_em limit 1)
      from fornecedores f where f.id = v_uf.fornecedor_id;
end $$;

-- ---------------------------------------------------------------------
-- Agendamento pelo portal: só fornecedor logado, com motorista dele
-- ---------------------------------------------------------------------
create or replace function solicitar_agendamento(
  p_slug           text,
  p_operacao       operacao_t,
  p_tipo_carga_id  uuid,
  p_inicio         timestamptz,
  p_motorista_id   uuid,
  p_placa          text,
  p_nota_fiscal    text default null,
  p_qtd_paletes    int  default null,
  p_observacao     text default null
)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_u       unidades;
  v_forn    fornecedores;
  v_mot     motoristas;
  v_transp  transportadoras;
  v_placa   text := upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_doca    uuid;
  v_codigo  text;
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

  select h.doca_id into v_doca
    from horarios_livres(p_slug, (p_inicio at time zone v_u.fuso_horario)::date, p_tipo_carga_id, p_operacao) h
   where h.inicio = p_inicio
   limit 1;
  if v_doca is null then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  begin
    insert into agendamentos (
      empresa_id, unidade_id, doca_id, fornecedor_id, transportadora_id, motorista_id, tipo_carga_id,
      operacao, inicio, status, fornecedor, nota_fiscal, qtd_paletes, placa, motorista_nome,
      motorista_whatsapp, observacao, origem)
    values (
      v_u.empresa_id, v_u.id, v_doca, v_forn.id, v_transp.id, v_mot.id, p_tipo_carga_id,
      p_operacao, p_inicio,
      case when v_u.aprovacao_automatica then 'confirmado'::status_agendamento_t
           else 'solicitado'::status_agendamento_t end,
      v_forn.nome, p_nota_fiscal, p_qtd_paletes, v_placa, v_mot.nome,
      v_mot.whatsapp, p_observacao, 'link')
    returning codigo into v_codigo;
  exception when exclusion_violation then
    raise exception 'Alguém acabou de reservar esse horário. Escolha outro.';
  end;

  return v_codigo;
end $$;

revoke execute on function registrar_fornecedor(text, text, text, text) from public, anon;
revoke execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, text, text, int, text)
  from public, anon;
grant execute on function registrar_fornecedor(text, text, text, text) to authenticated;
grant execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, text, text, int, text)
  to authenticated;
grant execute on function minha_conta_no_link(text) to anon, authenticated;

-- Endereço do portal do fornecedor logado (para levá-lo ao lugar certo se entrar pelo painel)
create or replace function meu_portal()
returns text language sql stable security definer set search_path = public as $$
  select u.slug_publico
    from usuarios_fornecedor uf
    join unidades u on u.empresa_id = uf.empresa_id
   where uf.id = auth.uid()
   order by u.criado_em
   limit 1
$$;
revoke execute on function meu_portal() from public, anon;
grant execute on function meu_portal() to authenticated;
