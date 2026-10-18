-- 0019: ajustes apontados pelo assessor de segurança do Supabase
--  * funções de gatilho não podem ser chamadas pela API (tira a permissão de execução)
--  * search_path fixo nas funções auxiliares
-- Rode no SQL Editor do Supabase, em ordem (depois da 0018), uma vez.

begin;

do $$
declare f record;
begin
  -- Funções de gatilho: só o próprio banco as usa
  for f in
    select p.oid::regprocedure as assinatura
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.assinatura);
  end loop;
end $$;

alter function so_digitos(text) set search_path = public;
alter function doca_atende(operacao_doca_t, operacao_t) set search_path = public;
alter function chave_nfe_valida(text) set search_path = public;
alter function foto_da_empresa(text, uuid) set search_path = public;
alter function trg_transportadora_protege_bloqueio() set search_path = public;
alter function trg_transportadora_insert_limpo() set search_path = public;
alter function trg_agendamento_horarios() set search_path = public;
alter function trg_agendamento_valida_status() set search_path = public;
alter function trg_agendamento_foto() set search_path = public;

commit;
