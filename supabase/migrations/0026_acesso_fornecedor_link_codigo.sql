-- 0026: acesso do fornecedor por link permanente + código por e-mail
-- (desenho de 10/12/2026, fase 2a; decisões de Oséas em 12/12/2026).
--
-- A fábrica cadastra o e-mail de acesso do fornecedor e gera um link
-- permanente /f/<token>. A cada acesso, o fornecedor pede um código de
-- 6 dígitos, que vai para o e-mail cadastrado; o link é só a porta, a
-- credencial é o código. O login com senha (convite) continua existindo.
--
-- Segurança: token e código são guardados só como hash SHA-256 (o texto
-- puro só existe no link entregue ao fornecedor e no e-mail). As três
-- tabelas novas ficam com RLS ligado e SEM nenhuma policy, e sem
-- permissão para anon/authenticated (mesmo padrão de arquivos_apagar,
-- 0016): só o servidor, com a service role, lê e escreve nelas. O
-- navegador nunca vê hash de token nem de código.
--
-- A 0025 continua reservada para a PR-A (NF no protocolo); esta migration
-- é independente dela (só tabelas novas e uma coluna), então pode rodar
-- antes ou depois sem conflito.
--
-- Rode no SQL Editor do Supabase, uma vez.

-- E-mail para onde o código de acesso é enviado (cadastrado pela fábrica).
-- Fica vazio para fornecedores que só usam o acesso com senha.
alter table fornecedores add column if not exists email_acesso text;

-- Links permanentes: um ativo por fornecedor; gerar outro revoga o anterior.
create table if not exists fornecedor_links (
  id            uuid primary key default gen_random_uuid(),
  fornecedor_id uuid not null references fornecedores (id) on delete cascade,
  empresa_id    uuid not null references empresas (id) on delete cascade,
  token_hash    text not null unique,
  criado_por    uuid references auth.users (id) on delete set null,
  criado_em     timestamptz not null default now(),
  revogado_em   timestamptz,
  revogado_por  uuid references auth.users (id) on delete set null
);

create unique index if not exists fornecedor_links_um_ativo
  on fornecedor_links (fornecedor_id) where revogado_em is null;
create index if not exists fornecedor_links_empresa_idx
  on fornecedor_links (empresa_id, fornecedor_id);

-- Códigos de acesso: 6 dígitos, valem até 23:59 (America/Sao_Paulo) do
-- dia da emissão e podem ser reutilizados nos acessos daquele dia —
-- decisão de Oséas em 12/12/2026, para o fornecedor ter tempo suficiente
-- de usar; expira_em é calculado no app.
-- tentativas conta os erros; ao chegar no limite (5 no app) o código é
-- bloqueado (invalidado_em) e o fornecedor pede um novo. Pedir um código
-- novo também invalida o anterior: só o último código vale.
create table if not exists fornecedor_codigos (
  id            uuid primary key default gen_random_uuid(),
  link_id       uuid not null references fornecedor_links (id) on delete cascade,
  codigo_hash   text not null,
  criado_em     timestamptz not null default now(),
  expira_em     timestamptz not null,
  tentativas    int not null default 0,
  invalidado_em timestamptz
);

create index if not exists fornecedor_codigos_link_idx
  on fornecedor_codigos (link_id, criado_em desc);

-- Auditoria simples do acesso: pedido de código, erro, entrada, geração
-- e revogação do link. O admin vê o último acesso na tela de fornecedores.
create table if not exists acessos_fornecedor (
  id            bigint generated always as identity primary key,
  link_id       uuid references fornecedor_links (id) on delete set null,
  fornecedor_id uuid references fornecedores (id) on delete set null,
  empresa_id    uuid references empresas (id) on delete set null,
  evento        text not null check (evento in (
                  'link_gerado', 'link_revogado',
                  'codigo_solicitado', 'codigo_invalido', 'envio_falhou',
                  'login_sucesso', 'login_falha')),
  detalhe       text,
  ip            text,
  criado_em     timestamptz not null default now()
);

create index if not exists acessos_fornecedor_empresa_idx
  on acessos_fornecedor (empresa_id, criado_em desc);
create index if not exists acessos_fornecedor_fornecedor_idx
  on acessos_fornecedor (fornecedor_id, criado_em desc);

-- Só o servidor (service role) acessa: RLS sem policy + sem grant.
alter table fornecedor_links    enable row level security;
alter table fornecedor_codigos  enable row level security;
alter table acessos_fornecedor  enable row level security;

revoke all on fornecedor_links, fornecedor_codigos, acessos_fornecedor
  from anon, authenticated;
