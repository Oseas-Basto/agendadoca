-- AgendaDoca — corrige o aceite do convite de planejador vinculado
-- Rode no SQL Editor do Supabase, uma vez, ANTES do merge da PR
-- "Corrige aceite do convite de planejador".
--
-- Na prática, rodar esta migration já destrava o aceite na hora, mesmo
-- antes do merge: a correção é só de banco (funções), nenhum código da
-- tela muda. O merge depois só registra o arquivo no repositório.
--
-- O bug (26/12/2026): convite criado pelo botão "+ Cadastrar
-- planejador" (migration 0032) guarda planejador_de_fornecedor_id e,
-- ao aceitar, aceitar_convite vincula o novo planejador como
-- responsável do fornecedor sem responsável. Mas a ordem dentro da
-- função é: (1) insere em usuarios — a pessoa já vira planejador;
-- (2) marca o convite aceito; (3) update fornecedores set
-- planejador_id = ela. A trigger da 0033 (trg_fornecedores_planejador)
-- vê um planejador alterando fornecedor que não é dele (old
-- planejador_id nulo) e barra com "O planejador só altera os
-- fornecedores dele e não troca o responsável." A transação inteira
-- volta atrás: ninguém entra na equipe por esse convite.
-- (Não dá para inverter a ordem: planejador_id tem FK para usuarios,
-- então o vínculo só pode vir depois do insert.)
--
-- A correção, sem abrir brecha:
--   * aceitar_convite, depois de validar token/e-mail/expiração e de
--     marcar o convite aceito, levanta uma flag transacional
--     (set_config local, some no fim da transação) com o id do
--     fornecedor do convite, faz o vínculo e baixa a flag.
--   * A trigger só deixa passar o update null -> auth.uid() quando a
--     flag aponta para ESTE fornecedor E existe o convite
--     correspondente já aceito por esta pessoa (papel planejador,
--     mesma empresa, planejador_de_fornecedor_id = este fornecedor) E
--     nenhuma outra coluna muda.
--   * Fora do aceite, nada muda: planejador continua sem conseguir se
--     atribuir fornecedor sem responsável ou de outro, nem trocar o
--     responsável, nem pela API direta — a flag só existe dentro da
--     transação de aceitar_convite (quem chama a API não tem como
--     levantá-la) e o convite aceito sozinho não basta.

begin;

-- ---------------------------------------------------------------------
-- Trigger da 0033 + exceção estreita do aceite de convite
-- ---------------------------------------------------------------------
create or replace function trg_fornecedores_planejador()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Só limita quem está logado como planejador. Admin, service role e
  -- funções do sistema (sem papel) seguem como antes.
  if not sou('{planejador}') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.planejador_id is distinct from auth.uid()
       or new.empresa_id is distinct from minha_empresa() then
      raise exception 'O planejador só cadastra fornecedor para si mesmo, na empresa dele.';
    end if;
    -- Nasce limpo: faltas e bloqueio são do sistema/admin.
    new.faltas := 0;
    new.bloqueado := false;
    return new;
  end if;

  -- UPDATE: exceção do aceite de convite vinculado (0032). Só o
  -- vínculo inicial, só dentro da transação de aceitar_convite (flag
  -- local), só com o convite correspondente aceito por esta pessoa e
  -- sem tocar em nenhuma outra coluna.
  if old.planejador_id is null
     and new.planejador_id = auth.uid()
     and new.empresa_id is not distinct from old.empresa_id
     and new.nome is not distinct from old.nome
     and new.cnpj is not distinct from old.cnpj
     and new.ativo is not distinct from old.ativo
     and new.email_acesso is not distinct from old.email_acesso
     and new.faltas is not distinct from old.faltas
     and new.bloqueado is not distinct from old.bloqueado
     and current_setting('agendadoca.aceite_convite_fornecedor', true) = old.id::text
     and exists (select 1 from convites c
                  where c.planejador_de_fornecedor_id = old.id
                    and c.empresa_id = old.empresa_id
                    and c.papel = 'planejador'
                    and c.aceito_por = auth.uid()) then
    return new;
  end if;

  if old.planejador_id is distinct from auth.uid()
     or new.planejador_id is distinct from old.planejador_id
     or new.empresa_id is distinct from old.empresa_id then
    raise exception 'O planejador só altera os fornecedores dele e não troca o responsável.';
  end if;
  if new.cnpj is distinct from old.cnpj
     or new.faltas is distinct from old.faltas
     or new.bloqueado is distinct from old.bloqueado then
    raise exception 'CNPJ, faltas e bloqueio só o administrador altera.';
  end if;
  return new;
end $$;
revoke execute on function trg_fornecedores_planejador() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- aceitar_convite: igual ao da 0032, levantando a flag transacional
-- em volta do vínculo do planejador ao fornecedor do convite.
-- ---------------------------------------------------------------------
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
    -- responsável, se o fornecedor ainda estiver sem um. A flag local
    -- avisa a trigger da 0033 que este update é o vínculo do aceite
    -- (ela confere também o convite aceito); some no fim da transação.
    if v_c.planejador_de_fornecedor_id is not null then
      perform set_config('agendadoca.aceite_convite_fornecedor',
                         v_c.planejador_de_fornecedor_id::text, true);
      update fornecedores
         set planejador_id = v_uid
       where id = v_c.planejador_de_fornecedor_id
         and empresa_id = v_c.empresa_id
         and planejador_id is null;
      perform set_config('agendadoca.aceite_convite_fornecedor', '', true);
    end if;
  end if;
  return v_c.empresa_id;
end $$;
revoke execute on function aceitar_convite(text, text) from public, anon;
grant  execute on function aceitar_convite(text, text) to authenticated;

commit;
