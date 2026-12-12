-- 0027: chegada antecipada na portaria (pedido de Oséas em 12/12/2026).
--
-- A tela principal da portaria continua mostrando só os esperados do dia.
-- Quando um veículo agendado para uma data futura (amanhã, por exemplo)
-- chega antes, a portaria encontra o agendamento na pesquisa — com a data
-- de agendamento visível — e registra a chegada antecipada. Isso abre um
-- caso em chegadas_antecipadas, aguardando a decisão do recebimento
-- (operador, fiscal ou admin; a portaria só registra):
--
--   * Encaixar na agenda do dia: o agendamento passa a valer para hoje,
--     no mesmo horário do dia (se esse horário já passou, a partir de
--     agora), mantendo a duração e registrando a data original e quem
--     autorizou. A capacidade do horário é conferida antes (mesma regra
--     vagas_no_periodo do trigger de capacidade): sem vaga, a decisão é
--     recusada com mensagem clara e o caso continua aguardando.
--     O check-in normal na portaria fica liberado para hoje.
--   * Recusar: o caso é encerrado com motivo opcional, o veículo não
--     entra e o agendamento NÃO é cancelado — continua valendo para a
--     data original, sem gerar falta.
--
-- Tudo fica registrado: a tabela guarda quem registrou, quem decidiu,
-- quando, o motivo e a data original x a do encaixe, e cada passo também
-- vira evento em eventos_agendamento. O histórico da portaria mostra os
-- casos junto das entradas e saídas.
--
-- Segurança: RLS ligado; leitura só para admin, operador, fiscal e
-- portaria da própria empresa. Ninguém escreve direto na tabela: criar e
-- decidir só pelas funções abaixo (security definer), que conferem o
-- papel de novo no banco — mesmo padrão de fazer_checkin (0016).
--
-- A 0025 continua reservada para a PR-A (NF no protocolo); esta migration
-- é independente dela. Rode no SQL Editor do Supabase, uma vez.

alter type evento_t add value if not exists 'chegada_antecipada';
alter type evento_t add value if not exists 'encaixado';
alter type evento_t add value if not exists 'antecipada_recusada';

-- ---------------------------------------------------------------------
-- 1. Casos de chegada antecipada
-- ---------------------------------------------------------------------
create table if not exists chegadas_antecipadas (
  id              uuid primary key default gen_random_uuid(),
  empresa_id      uuid not null references empresas (id) on delete cascade,
  unidade_id      uuid not null,
  agendamento_id  uuid not null,
  status          text not null default 'aguardando'
                    check (status in ('aguardando', 'encaixado', 'recusado')),
  -- Retrato do agendamento no momento da chegada (a data original não se
  -- perde nem quando o encaixe move o agendamento para hoje)
  agendado_para   timestamptz not null,
  placa           text,
  motorista_nome  text,
  transportadora_nome text,
  foto            text,
  registrado_por  uuid references usuarios (id) on delete set null,
  registrado_em   timestamptz not null default now(),
  decidido_por    uuid references usuarios (id) on delete set null,
  decidido_em     timestamptz,
  motivo_recusa   text check (motivo_recusa is null or char_length(motivo_recusa) <= 300),
  encaixado_para  timestamptz,
  foreign key (agendamento_id, empresa_id)
    references agendamentos (id, empresa_id) on delete cascade,
  foreign key (unidade_id, empresa_id)
    references unidades (id, empresa_id) on delete cascade
);

-- Um caso aguardando por agendamento (recusado pode registrar de novo)
create unique index if not exists chegadas_antecipadas_um_aguardando
  on chegadas_antecipadas (agendamento_id) where status = 'aguardando';
create index if not exists chegadas_antecipadas_empresa_idx
  on chegadas_antecipadas (empresa_id, status, registrado_em desc);
create index if not exists chegadas_antecipadas_agendamento_idx
  on chegadas_antecipadas (agendamento_id, registrado_em desc);

alter table chegadas_antecipadas enable row level security;

drop policy if exists equipe_le on chegadas_antecipadas;
create policy equipe_le on chegadas_antecipadas
  for select to authenticated
  using (empresa_id = (select minha_empresa())
         and (select sou('{admin,operador,fiscal,portaria}')));

-- Só lê pela API; criar e decidir é pelas funções abaixo
revoke all on chegadas_antecipadas from anon, authenticated;
grant select on chegadas_antecipadas to authenticated;

-- ---------------------------------------------------------------------
-- 2. Horário proposto do encaixe: hoje, no mesmo horário do agendamento
--    original; se esse horário já passou hoje, a partir de agora
--    (arredondado para cima em múltiplos de 5 minutos).
-- ---------------------------------------------------------------------
create or replace function horario_encaixe(p_inicio timestamptz, p_fuso text)
returns timestamptz language sql stable as $$
  select greatest(
    ((now() at time zone p_fuso)::date + (p_inicio at time zone p_fuso)::time) at time zone p_fuso,
    to_timestamp(ceil(extract(epoch from now()) / 300) * 300)
  )
$$;
revoke execute on function horario_encaixe(timestamptz, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Portaria registra a chegada antecipada (não é check-in: o veículo
--    fica aguardando a decisão do recebimento)
-- ---------------------------------------------------------------------
create or replace function registrar_chegada_antecipada(
  p_agendamento uuid, p_placa text default null, p_motorista_nome text default null,
  p_transportadora text default null, p_foto text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_u      unidades;
  v_placa  text := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_mot    text := nullif(left(trim(coalesce(p_motorista_nome, '')), 120), '');
  v_transp text := nullif(left(trim(coalesce(p_transportadora, '')), 120), '');
  v_foto   text := nullif(p_foto, '');
  v_caso   uuid;
begin
  if not sou('{portaria,admin}') then
    raise exception 'Sem permissão: a chegada antecipada é registrada pela portaria.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  select * into v_u from unidades where id = v_ag.unidade_id;

  if v_ag.status::text in ('chegou', 'em_doca', 'liberado', 'concluido') then
    raise exception 'Este caminhão já fez check-in.';
  end if;
  if v_ag.status::text in ('cancelado', 'recusado', 'no_show') then
    raise exception 'Este agendamento foi %. Registre como entrada sem agendamento ou peça um novo agendamento.',
      case v_ag.status::text when 'cancelado' then 'cancelado'
                             when 'recusado'  then 'recusado'
                             else 'marcado como não compareceu' end;
  end if;
  if (v_ag.inicio at time zone v_u.fuso_horario)::date <= (now() at time zone v_u.fuso_horario)::date then
    raise exception 'Este veículo está agendado para hoje. Faça o check-in normal.';
  end if;
  if exists (select 1 from chegadas_antecipadas c
              where c.agendamento_id = v_ag.id and c.status = 'aguardando') then
    raise exception 'A chegada antecipada deste veículo já foi registrada e aguarda a decisão do recebimento.';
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
  if v_foto is not null and not foto_da_empresa(v_foto, v_ag.empresa_id) then
    raise exception 'Foto inválida. Tire a foto de novo.';
  end if;
  if v_foto is null and v_ag.foto_motorista is null and v_u.foto_obrigatoria then
    raise exception 'Tire a foto do motorista antes de registrar a chegada.';
  end if;

  perform set_config('agendadoca.sistema', '1', true);
  -- Completa o que o fornecedor não informou (igual ao check-in), para o
  -- encaixe já cair na portaria com placa, motorista e foto prontos
  update agendamentos
     set placa               = coalesce(v_ag.placa, v_placa),
         motorista_nome      = coalesce(v_ag.motorista_nome, v_mot),
         foto_motorista      = coalesce(v_foto, v_ag.foto_motorista),
         transportadora_nome = case when v_ag.transportadora_id is null
                                    then coalesce(v_ag.transportadora_nome, v_transp)
                                    else v_ag.transportadora_nome end
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);

  insert into chegadas_antecipadas (
    empresa_id, unidade_id, agendamento_id, agendado_para,
    placa, motorista_nome, transportadora_nome, foto, registrado_por)
  values (
    v_ag.empresa_id, v_ag.unidade_id, v_ag.id, v_ag.inicio,
    coalesce(v_ag.placa, v_placa), coalesce(v_ag.motorista_nome, v_mot),
    coalesce(v_ag.transportadora_nome, v_transp), coalesce(v_foto, v_ag.foto_motorista),
    auth.uid())
  returning id into v_caso;

  insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
  values (v_ag.empresa_id, v_ag.id, 'chegada_antecipada'::text::evento_t, auth.uid(),
          jsonb_build_object('caso_id', v_caso, 'agendado_para', v_ag.inicio));

  return v_caso;
end $$;
revoke execute on function registrar_chegada_antecipada(uuid, text, text, text, text) from public, anon;
grant  execute on function registrar_chegada_antecipada(uuid, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Vagas do encaixe proposto (para a tela avisar antes de decidir)
-- ---------------------------------------------------------------------
create or replace function vagas_encaixe_antecipada(p_caso uuid)
returns table (vagas integer, novo_inicio timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  v_caso chegadas_antecipadas;
  v_ag   agendamentos;
  v_u    unidades;
begin
  if not sou('{admin,operador,fiscal}') then
    raise exception 'Sem permissão: quem decide a chegada antecipada é o recebimento.';
  end if;
  select * into v_caso from chegadas_antecipadas
   where id = p_caso and empresa_id = minha_empresa();
  if not found then
    raise exception 'Caso não encontrado.';
  end if;
  select * into v_ag from agendamentos where id = v_caso.agendamento_id;
  select * into v_u from unidades where id = v_ag.unidade_id;

  novo_inicio := horario_encaixe(v_caso.agendado_para, v_u.fuso_horario);
  vagas := coalesce(vagas_no_periodo(
    v_ag.unidade_id, v_ag.operacao, novo_inicio,
    novo_inicio + (v_ag.fim - v_ag.inicio), v_ag.id), 0);
  return next;
end $$;
revoke execute on function vagas_encaixe_antecipada(uuid) from public, anon;
grant  execute on function vagas_encaixe_antecipada(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Recebimento decide: encaixar na agenda do dia ou recusar
-- ---------------------------------------------------------------------
create or replace function decidir_chegada_antecipada(
  p_caso uuid, p_decisao text, p_motivo text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_caso   chegadas_antecipadas;
  v_ag     agendamentos;
  v_u      unidades;
  v_motivo text := nullif(left(trim(coalesce(p_motivo, '')), 300), '');
  v_inicio timestamptz;
  v_fim    timestamptz;
begin
  if not sou('{admin,operador,fiscal}') then
    raise exception 'Sem permissão: quem decide a chegada antecipada é o recebimento (operador, fiscal ou admin).';
  end if;
  if p_decisao not in ('encaixar', 'recusar') then
    raise exception 'Decisão inválida.';
  end if;

  select * into v_caso from chegadas_antecipadas
   where id = p_caso and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Caso não encontrado.';
  end if;
  if v_caso.status <> 'aguardando' then
    raise exception 'Este caso já foi decidido (%). Atualize a página.', v_caso.status;
  end if;

  select * into v_ag from agendamentos where id = v_caso.agendamento_id for update;
  select * into v_u from unidades where id = v_ag.unidade_id;

  if p_decisao = 'recusar' then
    -- O agendamento não é tocado: continua valendo para a data original
    update chegadas_antecipadas
       set status = 'recusado', decidido_por = auth.uid(), decidido_em = now(),
           motivo_recusa = v_motivo
     where id = v_caso.id;
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (v_ag.empresa_id, v_ag.id, 'antecipada_recusada'::text::evento_t, auth.uid(),
            jsonb_build_object('caso_id', v_caso.id, 'agendado_para', v_caso.agendado_para,
                               'motivo', v_motivo));
    return 'recusado';
  end if;

  -- Encaixar
  if v_ag.status::text not in ('solicitado', 'confirmado') then
    raise exception 'Este agendamento mudou de situação (%) e não pode mais ser encaixado. Atualize a página.',
      v_ag.status::text;
  end if;

  if (v_ag.inicio at time zone v_u.fuso_horario)::date > (now() at time zone v_u.fuso_horario)::date then
    v_inicio := horario_encaixe(v_caso.agendado_para, v_u.fuso_horario);
    v_fim := v_inicio + (v_ag.fim - v_ag.inicio);
    -- Mesma regra de capacidade da agenda: sem vaga, avisa e o caso
    -- continua aguardando (dá para tentar de novo ou recusar)
    if coalesce(vagas_no_periodo(v_ag.unidade_id, v_ag.operacao, v_inicio, v_fim, v_ag.id), 0) <= 0 then
      raise exception using errcode = 'AD001',
        message = 'Não há vaga hoje no horário do encaixe. O caso continua aguardando: tente de novo quando liberar ou recuse o veículo.';
    end if;
  else
    -- O dia do agendamento já chegou enquanto o caso aguardava:
    -- não precisa mover nada, é só liberar o check-in de hoje
    v_inicio := v_ag.inicio;
    v_fim := v_ag.fim;
  end if;

  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos
     set inicio = v_inicio,
         fim = v_fim,
         -- Encaixar é o recebimento aceitando atender hoje: se ainda era
         -- solicitação, passa a confirmado para o check-in ser direto
         status = 'confirmado'
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);

  update chegadas_antecipadas
     set status = 'encaixado', decidido_por = auth.uid(), decidido_em = now(),
         encaixado_para = v_inicio
   where id = v_caso.id;
  insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
  values (v_ag.empresa_id, v_ag.id, 'encaixado'::text::evento_t, auth.uid(),
          jsonb_build_object('caso_id', v_caso.id, 'agendado_para', v_caso.agendado_para,
                             'encaixado_para', v_inicio));
  return 'encaixado';
end $$;
revoke execute on function decidir_chegada_antecipada(uuid, text, text) from public, anon;
grant  execute on function decidir_chegada_antecipada(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Check-in direto de data futura não é mais aceito: veículo agendado
--    para outro dia passa pela chegada antecipada e pela decisão do
--    recebimento. (Mesma função de 0016, com essa trava e com a foto já
--    tirada no registro da chegada valendo para o check-in.)
-- ---------------------------------------------------------------------
create or replace function fazer_checkin(
  p_agendamento uuid, p_placa text default null, p_motorista_nome text default null,
  p_transportadora text default null, p_foto text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_u      unidades;
  v_placa  text := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_mot    text := nullif(left(trim(coalesce(p_motorista_nome, '')), 120), '');
  v_transp text := nullif(left(trim(coalesce(p_transportadora, '')), 120), '');
  v_foto   text := nullif(p_foto, '');
  v_sem_aprovacao boolean;
begin
  if not sou('{portaria,admin}') then
    raise exception 'Sem permissão: o check-in é feito pela portaria.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  select * into v_u from unidades where id = v_ag.unidade_id;
  if v_ag.status::text in ('chegou', 'em_doca', 'liberado', 'concluido') then
    raise exception 'Este caminhão já fez check-in.';
  end if;
  if v_ag.status::text in ('cancelado', 'recusado') then
    raise exception 'Este agendamento foi %. Registre como entrada sem agendamento ou peça um novo agendamento.',
      case v_ag.status::text when 'cancelado' then 'cancelado' else 'recusado' end;
  end if;
  if (v_ag.inicio at time zone v_u.fuso_horario)::date > (now() at time zone v_u.fuso_horario)::date then
    raise exception 'Este veículo está agendado para %. Registre a chegada antecipada na portaria para o recebimento decidir se encaixa na agenda de hoje.',
      to_char(v_ag.inicio at time zone v_u.fuso_horario, 'DD/MM "às" HH24:MI');
  end if;
  if v_ag.inicio > now() + interval '24 hours' or v_ag.inicio < now() - interval '24 hours' then
    raise exception 'Este agendamento é para %. O check-in só é aceito até 24 h antes ou depois do horário.',
      to_char(v_ag.inicio at time zone v_u.fuso_horario, 'DD/MM "às" HH24:MI');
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
  if v_foto is not null and not foto_da_empresa(v_foto, v_ag.empresa_id) then
    raise exception 'Foto inválida. Tire a foto de novo.';
  end if;
  if v_foto is null and v_ag.foto_motorista is null and v_u.foto_obrigatoria then
    raise exception 'Tire a foto do motorista antes do check-in.';
  end if;

  v_sem_aprovacao := v_ag.status::text = 'solicitado';

  perform set_config('agendadoca.sistema', '1', true);
  -- Marcado como "não compareceu" mas chegou (atrasado) dentro da janela: devolve a falta
  if v_ag.status::text = 'no_show' then
    update fornecedores f
       set faltas = greatest(f.faltas - 1, 0),
           bloqueado = f.bloqueado and (v_u.limite_faltas is not null and greatest(f.faltas - 1, 0) >= v_u.limite_faltas)
     where f.id = v_ag.fornecedor_id;
    update transportadoras t
       set faltas = greatest(t.faltas - 1, 0),
           bloqueada = t.bloqueada and (v_u.limite_faltas is not null and greatest(t.faltas - 1, 0) >= v_u.limite_faltas)
     where t.id = v_ag.transportadora_id;
  end if;
  update agendamentos
     set status              = 'chegou',
         precisa_liberacao   = v_sem_aprovacao,
         placa               = coalesce(v_ag.placa, v_placa),
         motorista_nome      = coalesce(v_ag.motorista_nome, v_mot),
         foto_motorista      = coalesce(v_foto, v_ag.foto_motorista),
         transportadora_nome = case when v_ag.transportadora_id is null
                                    then coalesce(v_ag.transportadora_nome, v_transp)
                                    else v_ag.transportadora_nome end
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
  return v_sem_aprovacao;
end $$;
revoke execute on function fazer_checkin(uuid, text, text, text, text) from public, anon;
grant  execute on function fazer_checkin(uuid, text, text, text, text) to authenticated;
