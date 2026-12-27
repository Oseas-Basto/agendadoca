-- AgendaDoca — planejador cadastra os próprios fornecedores
-- Rode no SQL Editor do Supabase, uma vez, ANTES do merge da PR
-- "Planejador cadastra os próprios fornecedores".
--
-- Pedido do Oséas (26/12/2026): se o planejador entrar, ele mesmo cria
-- os fornecedores dele, sem o admin precisar criar separado e vincular.
--
-- Regras que o banco passa a garantir (não é só a tela):
--   * Planejador INSERT: só na empresa dele e já como responsável
--     (planejador_id = ele mesmo). Não cria para outro planejador nem
--     sem responsável.
--   * Planejador UPDATE: só fornecedor dele, e o resultado continua
--     dele — não transfere para outro, não fica sem responsável e não
--     muda de empresa.
--   * Planejador não apaga fornecedor (sem policy de delete) e não
--     mexe em faltas/bloqueio/CNPJ (trigger abaixo): desbloquear por
--     faltas continua só do admin, pela função desbloquear_fornecedor.
--   * Admin: continua podendo tudo nos fornecedores da empresa dele,
--     inclusive trocar o planejador responsável (que precisa ser um
--     planejador da mesma empresa).
--   * Leitura: a equipe da empresa pesquisa todos os fornecedores dela
--     e vê de qual planejador cada um é (correção do Oséas em
--     26/12/2026). Escrever, só o dono ou o admin. Outra empresa,
--     nunca: tudo continua preso a minha_empresa().
--   * fornecedor_links continua só do servidor (service role, sem
--     policy — 0026): gerar/revogar/copiar o link passa pelas server
--     actions, que conferem empresa e posse antes de usar a service
--     role. Convites e usuários com senha continuam só do admin
--     (policies de convites/usuarios_fornecedor não mudam).

begin;

-- ---------------------------------------------------------------------
-- Leitura: planejador pesquisa todos os fornecedores da empresa dele
-- (antes, a equipe_le da 0015 limitava o planejador aos dele). Quem não
-- é da equipe não tem minha_empresa() e continua sem ver nada; o
-- fornecedor segue vendo só o próprio cadastro (fornecedor_proprio).
-- ---------------------------------------------------------------------
drop policy if exists equipe_le on fornecedores;
create policy equipe_le on fornecedores
  for select to authenticated
  using (empresa_id = (select minha_empresa()));

-- ---------------------------------------------------------------------
-- Policies de escrita em fornecedores
-- ---------------------------------------------------------------------
drop policy if exists equipe_altera on fornecedores;
drop policy if exists admin_altera on fornecedores;
drop policy if exists planejador_cria on fornecedores;
drop policy if exists planejador_altera on fornecedores;

create policy admin_altera on fornecedores
  for all to authenticated
  using (empresa_id = (select minha_empresa()) and (select sou('{admin}')))
  with check (empresa_id = (select minha_empresa()) and (select sou('{admin}'))
              and (planejador_id is null
                   or exists (select 1 from usuarios u where u.id = planejador_id
                                and u.empresa_id = fornecedores.empresa_id
                                and u.papel::text = 'planejador')));

create policy planejador_cria on fornecedores
  for insert to authenticated
  with check (empresa_id = (select minha_empresa())
              and (select sou('{planejador}'))
              and planejador_id = (select auth.uid()));

create policy planejador_altera on fornecedores
  for update to authenticated
  using (empresa_id = (select minha_empresa())
         and (select sou('{planejador}'))
         and planejador_id = (select auth.uid()))
  with check (empresa_id = (select minha_empresa())
              and (select sou('{planejador}'))
              and planejador_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- Trava de colunas para o planejador (vale também chamando a API direto)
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

  -- UPDATE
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

drop trigger if exists fornecedores_planejador on fornecedores;
create trigger fornecedores_planejador
  before insert or update on fornecedores
  for each row execute function trg_fornecedores_planejador();

commit;
