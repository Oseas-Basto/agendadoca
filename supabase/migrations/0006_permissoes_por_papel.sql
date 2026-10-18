-- =====================================================================
-- AgendaDoca · 0006 · Permissões por papel no banco
--
-- Antes: a política "empresa_propria" era FOR ALL em todas as tabelas, e o
-- papel (admin / operador / portaria) só era conferido nas telas. Como a
-- chave do Supabase é pública, qualquer usuário da equipe conseguia, pela
-- API, virar admin, mudar o plano da empresa ou até apagá-la.
--
-- Agora:
--   empresas ............ todos leem; ninguém altera pela API (só o servidor/service role)
--   usuarios ............ todos leem; só admin altera; ninguém muda o próprio papel;
--                         a empresa nunca fica sem admin
--   configurações ....... (unidades, docas, janelas, bloqueios, tipos de carga) todos leem; só admin altera
--   transportadoras,
--   motoristas,
--   fornecedores ........ todos leem; admin e operador alteram
--   agendamentos ........ todos leem; admin e operador criam/alteram;
--                         portaria só registra chegada, doca, saída e não comparecimento;
--                         ninguém apaga
--   eventos, notificações,
--   notas fiscais ....... só leitura (quem grava são as funções do sistema)
--
-- Pode rodar mais de uma vez.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Funções de apoio
-- ---------------------------------------------------------------------
create or replace function meu_papel()
returns papel_t language sql stable security definer set search_path = public as $$
  select papel from usuarios where id = auth.uid() and ativo
$$;

create or replace function tenho_papel(p_papeis papel_t[])
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(meu_papel() = any (p_papeis), false)
$$;

revoke execute on function meu_papel() from public, anon;
revoke execute on function tenho_papel(papel_t[]) from public, anon;
grant  execute on function meu_papel() to authenticated;
grant  execute on function tenho_papel(papel_t[]) to authenticated;

-- ---------------------------------------------------------------------
-- Remove as políticas antigas "faz tudo" da equipe
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['empresas', 'usuarios', 'unidades', 'docas', 'janelas_funcionamento', 'bloqueios',
                           'tipos_carga', 'transportadoras', 'motoristas', 'fornecedores', 'agendamentos',
                           'eventos_agendamento', 'notificacoes', 'notas_fiscais']
  loop
    execute format('drop policy if exists empresa_propria on %I', t);
    execute format('drop policy if exists equipe_le on %I', t);
    execute format('drop policy if exists equipe_altera on %I', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Leitura: toda a equipe ativa lê os dados da própria empresa
-- ---------------------------------------------------------------------
create policy equipe_le on empresas
  for select to authenticated using (id = minha_empresa());

do $$
declare t text;
begin
  foreach t in array array['usuarios', 'unidades', 'docas', 'janelas_funcionamento', 'bloqueios',
                           'tipos_carga', 'transportadoras', 'motoristas', 'fornecedores', 'agendamentos',
                           'eventos_agendamento', 'notificacoes', 'notas_fiscais']
  loop
    execute format(
      'create policy equipe_le on %I for select to authenticated using (empresa_id = minha_empresa())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Escrita: só quem tem o papel certo
-- (empresas, eventos, notificações e notas fiscais ficam sem política de escrita = só leitura)
-- ---------------------------------------------------------------------

-- Configurações e equipe: só admin
do $$
declare t text;
begin
  foreach t in array array['usuarios', 'unidades', 'docas', 'janelas_funcionamento', 'bloqueios', 'tipos_carga']
  loop
    execute format(
      'create policy equipe_altera on %I for all to authenticated
         using (empresa_id = minha_empresa() and tenho_papel(''{admin}''))
         with check (empresa_id = minha_empresa() and tenho_papel(''{admin}''))', t);
  end loop;
end $$;

-- Cadastros de parceiros: admin e operador
do $$
declare t text;
begin
  foreach t in array array['transportadoras', 'motoristas', 'fornecedores']
  loop
    execute format(
      'create policy equipe_altera on %I for all to authenticated
         using (empresa_id = minha_empresa() and tenho_papel(''{admin,operador}''))
         with check (empresa_id = minha_empresa() and tenho_papel(''{admin,operador}''))', t);
  end loop;
end $$;

-- Agendamentos: criar = admin/operador; alterar = toda a equipe (a portaria é limitada pelo trigger abaixo);
-- apagar = ninguém (use "cancelado")
drop policy if exists equipe_cria on agendamentos;
create policy equipe_cria on agendamentos
  for insert to authenticated
  with check (empresa_id = minha_empresa() and tenho_papel('{admin,operador}'));

create policy equipe_altera on agendamentos
  for update to authenticated
  using (empresa_id = minha_empresa())
  with check (empresa_id = minha_empresa());

-- ---------------------------------------------------------------------
-- Agendamentos: o que cada papel pode mudar
-- ---------------------------------------------------------------------
create or replace function trg_agendamento_permissao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_papel papel_t := meu_papel();
begin
  -- Funções do sistema (link público, rotinas) não passam por aqui como equipe
  if v_papel is null then
    return new;
  end if;

  if new.empresa_id is distinct from old.empresa_id or new.unidade_id is distinct from old.unidade_id
     or new.codigo is distinct from old.codigo or new.fornecedor_id is distinct from old.fornecedor_id then
    raise exception 'Sem permissão: não é possível mudar empresa, unidade, código ou fornecedor do agendamento.';
  end if;

  if v_papel = 'portaria' then
    if new.status is not distinct from old.status
       or not (   (old.status = 'confirmado' and new.status in ('chegou', 'no_show'))
               or (old.status = 'chegou'     and new.status = 'em_doca')
               or (old.status = 'em_doca'    and new.status = 'concluido')) then
      raise exception 'Sem permissão: a portaria só registra chegada, entrada na doca, saída e não comparecimento.';
    end if;
    -- só o status pode mudar (fim/periodo são calculados pelo banco)
    if (to_jsonb(new) - array['status', 'fim', 'periodo'])
       is distinct from (to_jsonb(old) - array['status', 'fim', 'periodo']) then
      raise exception 'Sem permissão: a portaria só altera a situação do agendamento.';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists agendamento_permissao on agendamentos;
create trigger agendamento_permissao
  before update on agendamentos
  for each row execute function trg_agendamento_permissao();

-- ---------------------------------------------------------------------
-- Usuários: ninguém muda o próprio papel/ativo, e a empresa nunca fica sem admin
-- ---------------------------------------------------------------------
create or replace function trg_usuarios_protege()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_restam int;
begin
  -- Servidor (service role), cadastro inicial e exclusão de conta no Auth: sem restrição
  if auth.uid() is null then
    return coalesce(new, old);
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.empresa_id is distinct from old.empresa_id then
      raise exception 'Sem permissão: não é possível mover um usuário de empresa.';
    end if;
    if old.id = auth.uid() and (new.papel is distinct from old.papel or new.ativo is distinct from old.ativo) then
      raise exception 'Sem permissão: você não pode mudar o próprio papel nem se desativar.';
    end if;
  end if;

  if tg_op = 'DELETE' and old.id = auth.uid() then
    raise exception 'Sem permissão: você não pode remover a si mesmo.';
  end if;

  -- Se um admin ativo deixa de ser admin ativo, precisa sobrar outro
  if old.papel = 'admin' and old.ativo
     and (tg_op = 'DELETE' or new.papel <> 'admin' or not new.ativo) then
    select count(*) into v_restam
      from usuarios
     where empresa_id = old.empresa_id and papel = 'admin' and ativo and id <> old.id;
    if v_restam = 0 then
      raise exception 'A empresa precisa ter pelo menos um administrador ativo.';
    end if;
  end if;

  return coalesce(new, old);
end $$;

drop trigger if exists usuarios_protege on usuarios;
create trigger usuarios_protege
  before update or delete on usuarios
  for each row execute function trg_usuarios_protege();
