-- 0018: ocorrência de agendamento antigo sem fornecedor ligado ao cadastro
--  * religa agendamentos antigos ao cadastro do fornecedor pelo nome (quando há um só com esse nome)
--  * a ocorrência procura o fornecedor pelo nome quando o agendamento não tem o vínculo
--  * se mesmo assim não achar, dá para escolher o fornecedor na própria ocorrência (rascunho)
--
-- Rode no SQL Editor do Supabase, em ordem (depois da 0017), uma vez.

begin;

-- Fornecedor da empresa com esse nome (só se for único)
create or replace function fornecedor_pelo_nome(p_empresa uuid, p_nome text)
returns uuid language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then min(f.id::text)::uuid end
    from fornecedores f
   where f.empresa_id = p_empresa
     and lower(trim(f.nome)) = lower(trim(coalesce(p_nome, '')))
$$;
revoke execute on function fornecedor_pelo_nome(uuid, text) from public, anon, authenticated;

-- 1. Agendamentos antigos: liga ao cadastro pelo nome
update agendamentos a
   set fornecedor_id = fornecedor_pelo_nome(a.empresa_id, a.fornecedor)
 where a.fornecedor_id is null
   and a.fornecedor is not null
   and fornecedor_pelo_nome(a.empresa_id, a.fornecedor) is not null;

-- 2. Ocorrência: fornecedor vem do agendamento; se ele não tiver, pelo nome; se nem assim, o escolhido
create or replace function trg_ocorrencia_prepara()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ag      agendamentos;
  v_escolha uuid := new.fornecedor_id;
begin
  if tg_op = 'INSERT' then
    new.criado_por := (select id from usuarios where id = auth.uid());
    new.status := 'rascunho';
    new.concluida_em := null; new.enviada_em := null; new.enviada_por := null; new.encerrada_em := null;
    new.observacao_planejador := null;
  elsif coalesce(current_setting('agendadoca.ocorrencia', true), '') <> '1' then
    -- Edição direta (rascunho): só nota, resumo, agendamento/fornecedor. O resto é controle.
    new.codigo := old.codigo; new.empresa_id := old.empresa_id; new.criado_por := old.criado_por;
    new.criado_em := old.criado_em; new.status := old.status; new.concluida_em := old.concluida_em;
    new.enviada_em := old.enviada_em; new.enviada_por := old.enviada_por; new.encerrada_em := old.encerrada_em;
    new.observacao_planejador := old.observacao_planejador;
  end if;
  if new.agendamento_id is not null then
    select * into v_ag from agendamentos where id = new.agendamento_id and empresa_id = new.empresa_id;
    if not found then
      raise exception 'Agendamento não encontrado.';
    end if;
    new.unidade_id  := v_ag.unidade_id;
    new.nota_fiscal := coalesce(nullif(trim(new.nota_fiscal), ''), v_ag.nota_fiscal);
    new.fornecedor_id := coalesce(v_ag.fornecedor_id,
                                  fornecedor_pelo_nome(v_ag.empresa_id, v_ag.fornecedor),
                                  -- agendamento sem fornecedor cadastrado: vale o escolhido na ocorrência
                                  (select f.id from fornecedores f where f.id = v_escolha and f.empresa_id = new.empresa_id));
    new.fornecedor := coalesce((select nome from fornecedores where id = new.fornecedor_id), v_ag.fornecedor);
  elsif new.fornecedor_id is not null then
    new.fornecedor := (select nome from fornecedores where id = new.fornecedor_id);
  end if;
  return new;
end $$;

-- 3. Ocorrências já abertas sem fornecedor: tenta de novo (o gatilho acima resolve)
update ocorrencias set fornecedor_id = fornecedor_id where fornecedor_id is null and status = 'rascunho';

-- 4. Mensagem mais clara ao concluir sem fornecedor
create or replace function mudar_ocorrencia(p_ocorrencia uuid, p_status text, p_observacao text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_oc ocorrencias;
  v_planejador_dono boolean;
begin
  select * into v_oc from ocorrencias where id = p_ocorrencia and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Ocorrência não encontrada.';
  end if;
  perform set_config('agendadoca.ocorrencia', '1', true);
  v_planejador_dono := sou('{planejador}') and exists (
    select 1 from fornecedores f where f.id = v_oc.fornecedor_id and f.planejador_id = auth.uid());

  if p_status = 'pendente' then
    if not sou('{admin,operador}') or v_oc.status <> 'rascunho' then
      raise exception 'Sem permissão para concluir esta ocorrência.';
    end if;
    if not exists (select 1 from ocorrencia_itens i where i.ocorrencia_id = v_oc.id) then
      raise exception 'Inclua pelo menos um item (falta, sobra, avaria…) antes de concluir.';
    end if;
    if v_oc.fornecedor_id is null then
      raise exception 'Escolha o fornecedor cadastrado (campo Fornecedor) e clique em Salvar antes de concluir.';
    end if;
    update ocorrencias set status = 'pendente', concluida_em = now() where id = v_oc.id;
  elsif p_status = 'enviada' then
    if not (sou('{admin}') or v_planejador_dono) or v_oc.status not in ('pendente', 'enviada') then
      raise exception 'Sem permissão para marcar como enviada.';
    end if;
    update ocorrencias
       set status = 'enviada', enviada_em = now(), enviada_por = auth.uid(),
           observacao_planejador = coalesce(nullif(left(trim(coalesce(p_observacao, '')), 2000), ''), observacao_planejador)
     where id = v_oc.id;
  elsif p_status = 'encerrada' then
    if not (sou('{admin}') or v_planejador_dono) or v_oc.status not in ('pendente', 'enviada') then
      raise exception 'Sem permissão para encerrar esta ocorrência.';
    end if;
    update ocorrencias
       set status = 'encerrada', encerrada_em = now(),
           observacao_planejador = coalesce(nullif(left(trim(coalesce(p_observacao, '')), 2000), ''), observacao_planejador)
     where id = v_oc.id;
  elsif p_status = 'cancelada' then
    if not sou('{admin,operador}') or v_oc.status <> 'rascunho' then
      raise exception 'Só dá para cancelar uma ocorrência em rascunho.';
    end if;
    update ocorrencias set status = 'cancelada' where id = v_oc.id;
  elsif p_status = 'rascunho' then
    -- reabrir para corrigir (admin, antes de ir ao fornecedor)
    if not sou('{admin,operador}') or v_oc.status <> 'pendente' then
      raise exception 'Só dá para reabrir uma ocorrência que ainda não foi enviada ao fornecedor.';
    end if;
    update ocorrencias set status = 'rascunho', concluida_em = null where id = v_oc.id;
  else
    raise exception 'Situação inválida.';
  end if;
  perform set_config('agendadoca.ocorrencia', '', true);
end $$;

commit;
