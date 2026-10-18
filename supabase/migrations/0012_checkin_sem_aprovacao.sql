-- =====================================================================
-- AgendaDoca · 0012 · Ajustes da portaria
--
-- 1. Check-in de agendamento ainda não aprovado: a portaria registra a
--    chegada e o caminhão fica "aguardando liberação do operador".
-- 2. No check-in, a portaria completa transportadora, motorista e placa
--    que o fornecedor não informou (obrigatório se estiverem faltando).
-- 3. Setor das entradas sem agendamento é digitado pela portaria
--    (não precisa estar cadastrado).
--
-- Rode depois do 0011. Pode rodar mais de uma vez.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1 e 2. Agendamento
-- ---------------------------------------------------------------------
alter table agendamentos add column if not exists transportadora_nome text
  check (transportadora_nome is null or char_length(transportadora_nome) <= 120);
alter table agendamentos add column if not exists precisa_liberacao boolean not null default false;
comment on column agendamentos.transportadora_nome is 'Transportadora informada pela portaria quando o fornecedor não cadastrou.';
comment on column agendamentos.precisa_liberacao is 'Chegou sem o agendamento estar aprovado: o operador precisa liberar.';

-- Agora "solicitado" pode ir direto para "chegou" (check-in sem aprovação)
create or replace function trg_agendamento_valida_status()
returns trigger language plpgsql as $$
begin
  if new.status = old.status then
    return new;
  end if;
  if not (
       (old.status = 'solicitado' and new.status in ('confirmado', 'recusado', 'cancelado', 'chegou'))
    or (old.status = 'confirmado' and new.status in ('chegou', 'cancelado', 'no_show'))
    or (old.status = 'chegou'     and new.status in ('em_doca', 'cancelado'))
    or (old.status = 'em_doca'    and new.status = 'concluido')
  ) then
    raise exception 'Mudança de status inválida: % -> %', old.status, new.status;
  end if;
  -- Só chama para a doca depois que o operador liberar
  if new.status = 'em_doca' and new.precisa_liberacao then
    raise exception using errcode = 'AD002',
      message = 'Este caminhão chegou sem o agendamento aprovado. Libere a entrada antes de chamar para a doca.';
  end if;
  return new;
end $$;

drop function if exists fazer_checkin(uuid, text, text);

create or replace function fazer_checkin(
  p_agendamento    uuid,
  p_placa          text default null,
  p_motorista_nome text default null,
  p_transportadora text default null
)
returns boolean   -- true = chegou sem aprovação (avisar o operador)
language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_placa  text := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_mot    text := nullif(left(trim(coalesce(p_motorista_nome, '')), 120), '');
  v_transp text := nullif(left(trim(coalesce(p_transportadora, '')), 120), '');
  v_sem_aprovacao boolean;
begin
  if meu_papel() is null then
    raise exception 'Entre com um usuário da equipe.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.status not in ('solicitado', 'confirmado') then
    raise exception 'Este caminhão já fez check-in.';
  end if;

  if v_placa is not null and v_placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then
    raise exception 'Placa inválida. Use o formato ABC1234 ou ABC1D23.';
  end if;
  if v_ag.placa is null and v_placa is null then
    raise exception 'Informe a placa do veículo.';
  end if;
  if v_ag.motorista_nome is null and v_mot is null then
    raise exception 'Informe o nome do motorista.';
  end if;
  if v_ag.transportadora_id is null and v_ag.transportadora_nome is null and v_transp is null then
    raise exception 'Informe a transportadora.';
  end if;

  v_sem_aprovacao := v_ag.status = 'solicitado';

  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos
     set status              = 'chegou',
         precisa_liberacao   = v_sem_aprovacao,
         placa               = coalesce(v_ag.placa, v_placa),
         motorista_nome      = coalesce(v_ag.motorista_nome, v_mot),
         transportadora_nome = case when v_ag.transportadora_id is null
                                    then coalesce(v_ag.transportadora_nome, v_transp)
                                    else v_ag.transportadora_nome end
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);

  return v_sem_aprovacao;
end $$;
revoke execute on function fazer_checkin(uuid, text, text, text) from public, anon;
grant  execute on function fazer_checkin(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Setor digitado na entrada sem agendamento
-- ---------------------------------------------------------------------
alter table entradas add column if not exists setor text;
update entradas e set setor = s.nome from setores s where s.id = e.setor_id and e.setor is null;
update entradas set setor = 'Não informado' where setor is null;
alter table entradas alter column setor set not null;
alter table entradas drop constraint if exists entradas_setor_check;
alter table entradas add constraint entradas_setor_check check (length(trim(setor)) between 2 and 60);
alter table entradas alter column setor_id drop not null;

drop policy if exists equipe_registra on entradas;
create policy equipe_registra on entradas
  for insert to authenticated
  with check (empresa_id = minha_empresa());

revoke all on entradas from authenticated;
grant select on entradas to authenticated;
grant insert (empresa_id, unidade_id, setor, tipo, placa, pessoa_nome, empresa_origem, nota_fiscal, observacao)
  on entradas to authenticated;

commit;
