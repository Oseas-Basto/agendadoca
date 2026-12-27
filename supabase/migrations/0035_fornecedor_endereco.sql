-- =====================================================================
-- AgendaDoca · 0035 · Cadastro do fornecedor com endereço
-- O cadastro novo busca pelo CNPJ na base pública da Receita e já
-- preenche nome, razão social, endereço, CEP, telefone e contato (nome e e-mail). Esta migration
-- só cria onde guardar esses dados (todos opcionais: fornecedor antigo
-- e cadastro manual seguem funcionando sem eles).
--
-- As travas das migrations 0033/0034 não mudam: a trigger do planejador
-- só barra trocar responsável/empresa/CNPJ/faltas/bloqueio, então o
-- planejador salva o endereço dos fornecedores dele normalmente.
--
-- Rode ANTES de mergear a PR desta migration.
-- =====================================================================

begin;

alter table fornecedores
  add column if not exists razao_social text,
  add column if not exists telefone     text,
  add column if not exists logradouro   text,
  add column if not exists numero       text,
  add column if not exists complemento  text,
  add column if not exists bairro       text,
  add column if not exists cidade       text,
  add column if not exists uf           text,
  add column if not exists cep          text,
  add column if not exists contato_nome  text,
  add column if not exists contato_email text;

commit;
