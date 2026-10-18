-- =====================================================================
-- AgendaDoca · 0010 · Empresa nova se cadastra sozinha + equipe por convite
--
-- 1. criar_minha_empresa: quem acabou de criar a conta cria a própria empresa,
--    a primeira unidade (com o link), vira admin e já recebe uma configuração
--    inicial (2 docas, horário seg–sex 07–17, Paletizada e Carga batida).
-- 2. Convites: o admin gera um link para um e-mail com um papel
--    (admin/operador/portaria). Quem abre o link e entra com aquele e-mail
--    passa a fazer parte da equipe. Vale 7 dias.
--
-- Rode depois do 0009. Pode rodar mais de uma vez.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. Criar a própria empresa
-- ---------------------------------------------------------------------
create or replace function criar_minha_empresa(
  p_nome_empresa text,
  p_cnpj         text,
  p_nome         text,
  p_unidade      text,
  p_slug         text
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_email   text;
  v_cnpj    text := nullif(regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'), '');
  v_slug    text := lower(trim(coalesce(p_slug, '')));
  v_empresa uuid;
  v_unidade uuid;
  v_doca    uuid;
begin
  if v_uid is null then
    raise exception 'Entre na sua conta para criar a empresa.';
  end if;

  -- Um pedido por conta de cada vez (evita criar duas empresas com dois cliques)
  perform pg_advisory_xact_lock(hashtextextended('agendadoca:criar_empresa:' || v_uid::text, 0));

  if exists (select 1 from usuarios where id = v_uid and not ativo) then
    raise exception 'Seu acesso foi desativado. Fale com o administrador da sua empresa.';
  end if;
  select empresa_id into v_empresa from usuarios where id = v_uid;
  if found then
    return v_empresa;   -- já criada (ex.: clicou duas vezes)
  end if;
  if exists (select 1 from usuarios_fornecedor where id = v_uid) then
    raise exception 'Este e-mail já é usado por um fornecedor. Use outro e-mail para o armazém.';
  end if;

  select email into v_email from auth.users where id = v_uid;
  if length(trim(coalesce(p_nome_empresa, ''))) < 2 then
    raise exception 'Informe o nome da empresa.';
  end if;
  if length(trim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o seu nome.';
  end if;
  if v_cnpj is not null and length(v_cnpj) <> 14 then
    raise exception 'CNPJ precisa ter 14 números.';
  end if;
  if v_cnpj is not null and exists (select 1 from empresas where regexp_replace(cnpj, '\D', '', 'g') = v_cnpj) then
    raise exception 'Já existe uma empresa com esse CNPJ. Peça um convite para o administrador dela.';
  end if;
  if v_slug !~ '^[a-z0-9-]{3,60}$' then
    raise exception 'O endereço do link usa só letras minúsculas, números e hífen (3 a 60 caracteres).';
  end if;
  if exists (select 1 from unidades where slug_publico = v_slug) then
    raise exception 'Esse endereço de link já está em uso. Escolha outro.';
  end if;

  insert into empresas (nome, cnpj, plano)
  values (left(trim(p_nome_empresa), 120), v_cnpj, 'free')
  returning id into v_empresa;

  insert into unidades (empresa_id, nome, slug_publico, antecedencia_min_h, capacidade_descarga, capacidade_carga)
  values (v_empresa, left(coalesce(nullif(trim(p_unidade), ''), trim(p_nome_empresa)), 120), v_slug, 24, 1, 1)
  returning id into v_unidade;

  insert into usuarios (id, empresa_id, nome, email, papel)
  values (v_uid, v_empresa, left(trim(p_nome), 120), lower(v_email), 'admin');

  -- Configuração inicial (o admin ajusta em Configurações)
  insert into docas (empresa_id, unidade_id, nome, operacao) values
    (v_empresa, v_unidade, 'Doca 1', 'recebimento'),
    (v_empresa, v_unidade, 'Doca 2', 'expedicao');

  insert into janelas_unidade (empresa_id, unidade_id, dia_semana, hora_inicio, hora_fim, intervalo_slot_min)
  select v_empresa, v_unidade, dia, '07:00', '17:00', 30 from generate_series(1, 5) as dia;

  insert into tipos_carga (empresa_id, unidade_id, nome, duracao_min, minutos_por_palete) values
    (v_empresa, v_unidade, 'Paletizada', 20, 2),
    (v_empresa, v_unidade, 'Carga batida', 90, 0);

  return v_empresa;
end $$;

revoke execute on function criar_minha_empresa(text, text, text, text, text) from public, anon;

-- Mesmo CNPJ não vira duas empresas (compara só os números)
create unique index if not exists empresas_cnpj_digitos
  on empresas ((regexp_replace(cnpj, '\D', '', 'g'))) where cnpj is not null and cnpj <> '';

-- Ninguém entra numa empresa inserindo a si (ou a outra conta) direto pela API:
-- a entrada na equipe é só por criar_minha_empresa ou aceitar_convite.
revoke insert on usuarios from authenticated;
grant  execute on function criar_minha_empresa(text, text, text, text, text) to authenticated;

-- Endereço sugerido/livre para o link (tela de cadastro)
create or replace function slug_disponivel(p_slug text)
returns boolean language sql stable security definer set search_path = public as $$
  select lower(p_slug) ~ '^[a-z0-9-]{3,60}$'
     and not exists (select 1 from unidades where slug_publico = lower(p_slug))
$$;
grant execute on function slug_disponivel(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Convites para a equipe
-- ---------------------------------------------------------------------
create table if not exists convites (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas (id) on delete cascade,
  email       text not null check (email = lower(email) and email like '%_@_%'),
  papel       papel_t not null default 'operador',
  token       text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  criado_por  uuid references usuarios (id) on delete set null,
  criado_em   timestamptz not null default now(),
  expira_em   timestamptz not null default now() + interval '7 days',
  aceito_em   timestamptz,
  aceito_por  uuid references usuarios (id) on delete set null
);
create unique index if not exists convites_pendente_unico
  on convites (empresa_id, email) where aceito_em is null;

alter table convites enable row level security;
drop policy if exists equipe_le on convites;
create policy equipe_le on convites
  for select to authenticated using (empresa_id = minha_empresa() and tenho_papel('{admin}'));
drop policy if exists equipe_altera on convites;
create policy equipe_altera on convites
  for all to authenticated
  using (empresa_id = minha_empresa() and tenho_papel('{admin}'))
  with check (empresa_id = minha_empresa() and tenho_papel('{admin}'));
-- O admin só escolhe e-mail e papel; token, validade e aceite são do sistema.
-- Alterar não pode (cancele e crie outro); quem marca o aceite é aceitar_convite.
revoke all on convites from authenticated;
grant select, delete on convites to authenticated;
grant insert (empresa_id, email, papel, criado_por) on convites to authenticated;
drop trigger if exists convites_protege on convites;
drop function if exists trg_convites_protege();

-- Dados do convite para a tela pública /convite/<token>
create or replace function convite_publico(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'empresa', e.nome,
           'email', c.email,
           'papel', c.papel,
           'situacao', case when c.aceito_em is not null then 'aceito'
                            when c.expira_em < now() then 'expirado'
                            else 'valido' end)
    from convites c join empresas e on e.id = c.empresa_id
   where c.token = p_token
$$;
grant execute on function convite_publico(text) to anon, authenticated;

-- Quem está logado com o e-mail do convite entra na equipe
create or replace function aceitar_convite(p_token text, p_nome text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  v_c     convites;
begin
  if v_uid is null then
    raise exception 'Entre na sua conta para aceitar o convite.';
  end if;

  select * into v_c from convites where token = p_token for update;
  if not found then
    raise exception 'Convite não encontrado.';
  end if;
  if v_c.aceito_em is not null then
    if v_c.aceito_por = v_uid then
      return v_c.empresa_id;   -- já aceito por esta conta
    end if;
    raise exception 'Este convite já foi usado.';
  end if;
  if v_c.expira_em < now() then
    raise exception 'Este convite expirou. Peça um novo ao administrador.';
  end if;

  select lower(email) into v_email from auth.users where id = v_uid;
  if v_email is distinct from v_c.email then
    raise exception 'Este convite é para %. Entre com esse e-mail.', v_c.email;
  end if;
  if exists (select 1 from usuarios where id = v_uid) then
    raise exception 'Esta conta já faz parte de uma empresa.';
  end if;
  if exists (select 1 from usuarios_fornecedor where id = v_uid) then
    raise exception 'Este e-mail já é usado por um fornecedor. Peça o convite para outro e-mail.';
  end if;
  if length(trim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o seu nome.';
  end if;

  insert into usuarios (id, empresa_id, nome, email, papel)
  values (v_uid, v_c.empresa_id, left(trim(p_nome), 120), v_email, v_c.papel);

  update convites set aceito_em = now(), aceito_por = v_uid where id = v_c.id;
  return v_c.empresa_id;
end $$;

revoke execute on function aceitar_convite(text, text) from public, anon;
grant  execute on function aceitar_convite(text, text) to authenticated;

-- Situação da conta logada, para o painel saber o que mostrar
--   equipe | desativado | fornecedor | sem_empresa
create or replace function minha_situacao()
returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from usuarios where id = auth.uid() and ativo)     then 'equipe'
    when exists (select 1 from usuarios where id = auth.uid())               then 'desativado'
    when exists (select 1 from usuarios_fornecedor where id = auth.uid())    then 'fornecedor'
    else 'sem_empresa'
  end
$$;
revoke execute on function minha_situacao() from public, anon;
grant  execute on function minha_situacao() to authenticated;

commit;
