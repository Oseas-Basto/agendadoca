-- AgendaDoca — link permanente do fornecedor sempre visível para copiar
-- Rode no SQL Editor do Supabase, uma vez, ANTES do merge da PR
-- "Fornecedores: link permanente sempre visível para copiar".
--
-- Até aqui só o hash do token era guardado, então o link só aparecia na
-- hora de gerar. A pedido de Oséas (26/12/2026), o admin precisa copiar
-- o link quando quiser, na tela de Fornecedores. Para isso o token puro
-- passa a ser guardado nesta coluna nos links gerados daqui em diante.
--
-- Segurança: o link sozinho não entra — o fornecedor ainda precisa do
-- código enviado ao e-mail de acesso. A tabela continua acessível só
-- pelo servidor (service role, RLS sem policy, migration 0026) e o link
-- só é exibido na tela interna de Fornecedores, que é só do admin.
-- Links antigos ficam com token nulo: para ficarem visíveis, basta
-- gerar um novo uma vez (o anterior é revogado, como sempre).

alter table fornecedor_links add column if not exists token text;

-- ---------------------------------------------------------------------
-- Cadastrar planejador direto da tela de Fornecedores (26/12/2026)
--
-- Convite de equipe com papel "planejador" criado a partir da edição de
-- um fornecedor sem planejador responsável. A coluna abaixo guarda de
-- qual fornecedor ele será o responsável: ao aceitar o convite, a
-- vinculação é feita automaticamente (se o fornecedor ainda estiver sem
-- planejador). Não confundir com fornecedor_id, que é o convite de
-- usuário do fornecedor (acesso com senha).
alter table convites
  add column if not exists planejador_de_fornecedor_id uuid
    references fornecedores (id) on delete cascade;

grant insert (empresa_id, email, papel, criado_por, fornecedor_id,
              planejador_de_fornecedor_id)
  on convites to authenticated;

drop policy if exists equipe_altera on convites;
create policy equipe_altera on convites
  for all to authenticated
  using (empresa_id = minha_empresa() and tenho_papel('{admin}'))
  with check (empresa_id = minha_empresa() and tenho_papel('{admin}')
              and (fornecedor_id is null
                   or exists (select 1 from fornecedores f where f.id = fornecedor_id and f.empresa_id = convites.empresa_id))
              and (planejador_de_fornecedor_id is null
                   or (papel = 'planejador' and fornecedor_id is null
                       and exists (select 1 from fornecedores f where f.id = planejador_de_fornecedor_id and f.empresa_id = convites.empresa_id))));

-- Aceite do convite: igual ao da migration 0013, mais a vinculação
-- automática do planejador ao fornecedor do convite.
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
    if v_c.aceito_por = v_uid
       or exists (select 1 from usuarios_fornecedor uf where uf.id = v_uid and uf.fornecedor_id = v_c.fornecedor_id) then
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
    raise exception 'Este e-mail já tem acesso de fornecedor. Peça o convite para outro e-mail.';
  end if;
  if length(trim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o seu nome.';
  end if;

  if v_c.fornecedor_id is not null then
    if not exists (select 1 from fornecedores f
                    where f.id = v_c.fornecedor_id and f.empresa_id = v_c.empresa_id and f.ativo) then
      raise exception 'Este convite não é mais válido. Peça um novo ao administrador.';
    end if;
    insert into usuarios_fornecedor (id, fornecedor_id, empresa_id, nome, email)
    values (v_uid, v_c.fornecedor_id, v_c.empresa_id, left(trim(p_nome), 120), v_email);
    -- aceito_por aponta para usuarios (equipe); para fornecedor fica só a data
    update convites set aceito_em = now() where id = v_c.id;
  else
    insert into usuarios (id, empresa_id, nome, email, papel)
    values (v_uid, v_c.empresa_id, left(trim(p_nome), 120), v_email, v_c.papel);
    update convites set aceito_em = now(), aceito_por = v_uid where id = v_c.id;
    -- Convite criado na tela de Fornecedores: já vincula como planejador
    -- responsável, se o fornecedor ainda estiver sem um.
    if v_c.planejador_de_fornecedor_id is not null then
      update fornecedores
         set planejador_id = v_uid
       where id = v_c.planejador_de_fornecedor_id
         and empresa_id = v_c.empresa_id
         and planejador_id is null;
    end if;
  end if;
  return v_c.empresa_id;
end $$;
revoke execute on function aceitar_convite(text, text) from public, anon;
grant  execute on function aceitar_convite(text, text) to authenticated;
