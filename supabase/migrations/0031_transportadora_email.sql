-- 0031: e-mail da transportadora (decisão de 24/12/2026: cadastro com
-- nome, CNPJ, e-mail e telefone; o telefone segue na coluna whatsapp).
alter table transportadoras add column if not exists email text;
