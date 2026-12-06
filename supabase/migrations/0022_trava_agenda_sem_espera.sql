-- 0022: trava da agenda sem espera indefinida
-- Rode no SQL Editor do Supabase, em ordem (depois da 0021), uma vez.
--
-- A trava consultiva de trava_agenda_unidade usava pg_advisory_xact_lock,
-- que espera para sempre. Se outra transação segurava a trava da unidade,
-- a criação do agendamento travava sem responder e sem erro (o botão
-- "Agendar (já confirmado)" ficava sem concluir). Agora a função tenta
-- pegar a trava sem esperar (pg_try_advisory_xact_lock) e levanta uma
-- exceção amigável quando não consegue, para a UI mostrar o erro e o
-- usuário poder tentar de novo. Quem já segurava a trava continua
-- segurando até o fim da sua transação; a trava é solta no fim da
-- transação, como antes.

begin;

create or replace function trava_agenda_unidade(p_unidade uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('agendadoca:agenda:' || p_unidade::text, 0)) then
    raise exception 'A agenda está ocupada no momento. Tente de novo.';
  end if;
end $$;

commit;
