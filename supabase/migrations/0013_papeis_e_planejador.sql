-- =====================================================================
-- AgendaDoca · 0013 · Quem faz o quê
--
--   Admin ........ gestão da agenda: aprova pedidos de fornecedor, agenda,
--                  cria contas de planejadores e fornecedores, configura tudo.
--   Planejador ... agenda (já confirmado) só para os fornecedores pelos quais
--                  é responsável; vê os agendamentos desses fornecedores e
--                  edita/cancela os que ele mesmo criou.
--   Operador ..... chama o caminhão para a doca e marca o fim da operação
--                  (libera a doca). Também libera quem chegou sem aprovação.
--   Portaria ..... check-in e checkout (saída).
--   Fornecedor ... agenda pelo link (o admin aprova). A conta é criada por
--                  convite do admin; não existe mais autocadastro.
--
-- Rode depois do 0012. Pode rodar mais de uma vez.
-- =====================================================================

-- Valores novos de enum ficam fora da transação (o Postgres exige que
-- existam "confirmados" antes de serem usados).
alter type papel_t              add value if not exists 'planejador';
alter type status_agendamento_t add value if not exists 'liberado';   -- operação concluída, doca livre, aguardando saída
alter type evento_t             add value if not exists 'liberado';

begin;

-- ---------------------------------------------------------------------
-- 1. Colunas novas
-- ---------------------------------------------------------------------
alter table fornecedores add column if not exists planejador_id uuid references usuarios (id) on delete set null;
alter table fornecedores add column if not exists ativo boolean not null default true;
alter table agendamentos add column if not exists criado_por uuid references usuarios (id) on delete set null;
alter table convites     add column if not exists fornecedor_id uuid references fornecedores (id) on delete cascade;

grant insert (empresa_id, email, papel, criado_por, fornecedor_id) on convites to authenticated;

create or replace function sou(p_papeis text[])
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(meu_papel()::text = any (p_papeis), false)
$$;
revoke execute on function sou(text[]) from public, anon;
grant  execute on function sou(text[]) to authenticated;

-- ---------------------------------------------------------------------
-- 2. O que cada papel enxerga e altera
-- ---------------------------------------------------------------------
-- Agendamentos: planejador só vê os dos fornecedores dele (ou os que criou)
drop policy if exists equipe_le on agendamentos;
create policy equipe_le on agendamentos
  for select to authenticated
  using (empresa_id = minha_empresa()
         and (not sou('{planejador}')
              or criado_por = auth.uid()
              or fornecedor_id in (select f.id from fornecedores f where f.planejador_id = auth.uid())));

-- Criação direta pela API: ninguém (admin e planejador usam criar_agendamento_interno)
drop policy if exists equipe_cria on agendamentos;

-- Alteração direta: admin, operador e portaria (o trigger limita cada um); planejador só pelas funções
drop policy if exists equipe_altera on agendamentos;
create policy equipe_altera on agendamentos
  for update to authenticated
  using (empresa_id = minha_empresa() and sou('{admin,operador,portaria}'))
  with check (empresa_id = minha_empresa());

-- Notas, eventos e avisos: só de agendamentos que a pessoa enxerga
do $$
declare t text;
begin
  foreach t in array array['notas_fiscais', 'eventos_agendamento', 'notificacoes']
  loop
    execute format('drop policy if exists equipe_le on %I', t);
    execute format(
      'create policy equipe_le on %I for select to authenticated
         using (empresa_id = minha_empresa()
                and (not sou(''{planejador}'')
                     or exists (select 1 from agendamentos a where a.id = %I.agendamento_id)))', t, t);
  end loop;
end $$;

-- Fornecedores: planejador só vê os dele; só o admin cadastra e altera
drop policy if exists equipe_le on fornecedores;
create policy equipe_le on fornecedores
  for select to authenticated
  using (empresa_id = minha_empresa() and (not sou('{planejador}') or planejador_id = auth.uid()));
drop policy if exists equipe_altera on fornecedores;
create policy equipe_altera on fornecedores
  for all to authenticated
  using (empresa_id = minha_empresa() and sou('{admin}'))
  with check (empresa_id = minha_empresa() and sou('{admin}')
              and (planejador_id is null
                   or exists (select 1 from usuarios u where u.id = planejador_id
                                and u.empresa_id = fornecedores.empresa_id and u.papel::text = 'planejador')));

-- Transportadoras e motoristas: só o admin altera pelo painel (fornecedor continua cuidando das dele)
do $$
declare t text;
begin
  foreach t in array array['transportadoras', 'motoristas']
  loop
    execute format('drop policy if exists equipe_altera on %I', t);
    execute format(
      'create policy equipe_altera on %I for all to authenticated
         using (empresa_id = minha_empresa() and sou(''{admin}''))
         with check (empresa_id = minha_empresa() and sou(''{admin}''))', t);
  end loop;
end $$;

-- Entradas sem agendamento: só portaria e admin registram; planejador não vê
drop policy if exists equipe_le on entradas;
create policy equipe_le on entradas
  for select to authenticated using (empresa_id = minha_empresa() and not sou('{planejador}'));
drop policy if exists equipe_registra on entradas;
create policy equipe_registra on entradas
  for insert to authenticated
  with check (empresa_id = minha_empresa() and sou('{admin,portaria}'));

-- Usuários do fornecedor: o admin vê quem tem acesso
drop policy if exists empresa_propria on usuarios_fornecedor;
create policy empresa_propria on usuarios_fornecedor
  for select to authenticated using (empresa_id = minha_empresa() and sou('{admin}'));

-- ---------------------------------------------------------------------
-- 3. Ciclo do agendamento
--    ... chegou -> em_doca (operador) -> liberado (operador, doca livre)
--    -> concluido (portaria, checkout). em_doca -> concluido continua valendo.
-- ---------------------------------------------------------------------
create or replace function trg_agendamento_valida_status()
returns trigger language plpgsql as $$
begin
  if new.status = old.status then
    return new;
  end if;
  if not (
       (old.status::text = 'solicitado' and new.status::text in ('confirmado', 'recusado', 'cancelado', 'chegou'))
    or (old.status::text = 'confirmado' and new.status::text in ('chegou', 'cancelado', 'no_show'))
    or (old.status::text = 'chegou'     and new.status::text in ('em_doca', 'cancelado'))
    or (old.status::text = 'em_doca'    and new.status::text in ('liberado', 'concluido'))
    or (old.status::text = 'liberado'   and new.status::text = 'concluido')
  ) then
    raise exception 'Mudança de status inválida: % -> %', old.status, new.status;
  end if;
  if new.status::text = 'em_doca' and new.precisa_liberacao then
    raise exception using errcode = 'AD002',
      message = 'Este caminhão chegou sem o agendamento aprovado. Libere a entrada antes de chamar para a doca.';
  end if;
  return new;
end $$;

create or replace function trg_agendamento_permissao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_papel text := meu_papel()::text;
  v_mudou text;
begin
  -- Funções do sistema (link, check-in, agendamento interno) já conferem quem pode
  if v_papel is null or current_setting('agendadoca.sistema', true) = '1' then
    return new;
  end if;

  if new.empresa_id is distinct from old.empresa_id or new.unidade_id is distinct from old.unidade_id
     or new.codigo is distinct from old.codigo or new.fornecedor_id is distinct from old.fornecedor_id then
    raise exception 'Sem permissão: não é possível mudar empresa, unidade, código ou fornecedor do agendamento.';
  end if;

  if v_papel = 'admin' then
    return new;
  end if;

  if v_papel = 'planejador' then
    raise exception 'Sem permissão: use Editar ou Cancelar em Agendamentos.';
  end if;

  if v_papel = 'portaria' then
    if not (old.status::text in ('em_doca', 'liberado') and new.status::text = 'concluido') then
      raise exception 'Sem permissão: a portaria faz check-in e checkout.';
    end if;
    if (to_jsonb(new) - array['status', 'periodo'])
       is distinct from (to_jsonb(old) - array['status', 'periodo']) then
      raise exception 'Sem permissão: a portaria só registra a saída.';
    end if;
    return new;
  end if;

  -- Operador: chamar para a doca, trocar a doca, liberar a doca, liberar/recusar quem chegou sem aprovação
  if new.status is distinct from old.status
     and not (   (old.status::text = 'chegou'  and new.status::text = 'em_doca')
              or (old.status::text = 'chegou'  and new.status::text = 'cancelado' and old.precisa_liberacao)
              or (old.status::text = 'em_doca' and new.status::text = 'liberado')) then
    raise exception 'Sem permissão: o operador chama o caminhão para a doca e libera a doca. Aprovação é com o administrador; saída é com a portaria.';
  end if;
  if (to_jsonb(new) - array['status', 'doca_id', 'precisa_liberacao', 'periodo'])
     is distinct from (to_jsonb(old) - array['status', 'doca_id', 'precisa_liberacao', 'periodo']) then
    raise exception 'Sem permissão: o operador só altera a doca e a situação do caminhão.';
  end if;
  if new.precisa_liberacao and not old.precisa_liberacao then
    raise exception 'Sem permissão: não é possível voltar a exigir liberação.';
  end if;
  return new;
end $$;

-- Evento "liberado" no histórico (doca liberada)
create or replace function trg_agendamento_pos_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_evento  evento_t;
  v_usuario uuid := (select id from usuarios where id = auth.uid());
  v_detalhe jsonb := '{}';
begin
  if tg_op = 'INSERT' then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, 'criado', v_usuario, jsonb_build_object('origem', new.origem));
  end if;

  -- Troca de doca de quem já está em doca: registra e avisa o motorista da nova doca
  if tg_op = 'UPDATE' and new.status = 'em_doca' and old.status = 'em_doca'
     and new.doca_id is distinct from old.doca_id then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, 'em_doca', v_usuario,
            jsonb_build_object('doca_id', new.doca_id,
                               'doca', (select nome from docas where id = new.doca_id),
                               'doca_anterior', (select nome from docas where id = old.doca_id),
                               'troca', true));
    if new.motorista_whatsapp is not null then
      insert into notificacoes (empresa_id, agendamento_id, canal, destino, template)
      values (new.empresa_id, new.id, 'whatsapp', new.motorista_whatsapp, 'chamado_para_doca');
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  v_evento := case new.status
    when 'confirmado' then 'aprovado'  when 'recusado'  then 'recusado'
    when 'cancelado'  then 'cancelado' when 'chegou'    then 'chegou'
    when 'em_doca'    then 'em_doca'   when 'concluido' then 'concluido'
    when 'no_show'    then 'no_show'   when 'liberado'  then 'liberado'
    else null end;

  if new.status = 'em_doca' then
    v_detalhe := jsonb_build_object('doca_id', new.doca_id,
                                    'doca', (select nome from docas where id = new.doca_id));
  end if;

  if v_evento is not null then
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
    values (new.empresa_id, new.id, v_evento, v_usuario, v_detalhe);
  end if;

  if new.status = 'no_show' and new.transportadora_id is not null then
    update transportadoras t
       set faltas = t.faltas + 1, bloqueada = (t.faltas + 1) >= u.limite_faltas
      from unidades u
     where t.id = new.transportadora_id and u.id = new.unidade_id;
  end if;

  if new.motorista_whatsapp is not null and new.status in ('confirmado', 'recusado', 'em_doca') then
    insert into notificacoes (empresa_id, agendamento_id, canal, destino, template)
    values (new.empresa_id, new.id, 'whatsapp', new.motorista_whatsapp,
            case new.status when 'confirmado' then 'agendamento_confirmado'
                            when 'recusado'   then 'agendamento_recusado'
                            else 'chamado_para_doca' end);
  end if;

  return new;
end $$;


-- ---------------------------------------------------------------------
-- 4. Check-in só portaria e admin; saída de entradas também
-- ---------------------------------------------------------------------
create or replace function fazer_checkin(
  p_agendamento    uuid,
  p_placa          text default null,
  p_motorista_nome text default null,
  p_transportadora text default null
)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_placa  text := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_mot    text := nullif(left(trim(coalesce(p_motorista_nome, '')), 120), '');
  v_transp text := nullif(left(trim(coalesce(p_transportadora, '')), 120), '');
  v_sem_aprovacao boolean;
begin
  if not sou('{portaria,admin}') then
    raise exception 'Sem permissão: o check-in é feito pela portaria.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.status::text not in ('solicitado', 'confirmado') then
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

  v_sem_aprovacao := v_ag.status::text = 'solicitado';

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

create or replace function registrar_saida_entrada(p_entrada uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not sou('{portaria,admin}') then
    raise exception 'Sem permissão: a saída é registrada pela portaria.';
  end if;
  update entradas
     set saida_em = now(), saida_por = auth.uid()
   where id = p_entrada and empresa_id = minha_empresa() and saida_em is null;
  if not found then
    raise exception 'Essa entrada já teve a saída registrada.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. Agendamento interno (admin e planejador): já entra confirmado
-- ---------------------------------------------------------------------

-- Horários que cabem na janela do dia (sem antecedência mínima; só não aceita passado)
create or replace function horarios_internos(
  p_dia            date,
  p_tipo_carga_id  uuid,
  p_operacao       operacao_t,
  p_qtd_paletes    int,
  p_ignorar        uuid default null
)
returns table (inicio timestamptz, fim timestamptz, vagas int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_u   unidades;
  v_dur int;
begin
  if not sou('{admin,planejador}') then
    raise exception 'Sem permissão.';
  end if;
  select u.* into v_u from unidades u where u.empresa_id = minha_empresa() order by u.criado_em limit 1;
  select duracao_agendamento(t.id, p_qtd_paletes) into v_dur
    from tipos_carga t where t.id = p_tipo_carga_id and t.unidade_id = v_u.id and t.ativo;
  if v_dur is null then
    return;
  end if;
  return query
    select c.ini, c.ini + make_interval(mins => v_dur), v.vagas
      from janelas_unidade j
      cross join lateral generate_series(
        p_dia + j.hora_inicio, p_dia + j.hora_fim - make_interval(mins => v_dur),
        make_interval(mins => j.intervalo_slot_min)) as s(ts)
      cross join lateral (select (s.ts at time zone v_u.fuso_horario) as ini) c
      cross join lateral (
        select coalesce(vagas_no_periodo(v_u.id, p_operacao, c.ini, c.ini + make_interval(mins => v_dur), p_ignorar), 0) as vagas) v
     where j.unidade_id = v_u.id and j.dia_semana = extract(dow from p_dia)
       and c.ini > now() and v.vagas > 0
     order by c.ini;
end $$;

create or replace function criar_agendamento_interno(
  p_fornecedor_id uuid,
  p_operacao      operacao_t,
  p_tipo_carga_id uuid,
  p_inicio        timestamptz,
  p_qtd_paletes   int,
  p_observacao    text default null
)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_u      unidades;
  v_f      fornecedores;
  v_codigo text;
begin
  if not sou('{admin,planejador}') then
    raise exception 'Sem permissão: quem agenda pelo painel é o administrador ou o planejador.';
  end if;
  select * into v_f from fornecedores where id = p_fornecedor_id and empresa_id = minha_empresa() and ativo;
  if not found then
    raise exception 'Fornecedor não encontrado.';
  end if;
  if sou('{planejador}') and v_f.planejador_id is distinct from auth.uid() then
    raise exception 'Você só agenda para os fornecedores pelos quais é responsável.';
  end if;
  if p_qtd_paletes is null or p_qtd_paletes < 1 or p_qtd_paletes > 100 then
    raise exception 'Informe a quantidade de paletes (1 a 100).';
  end if;
  select u.* into v_u from unidades u where u.empresa_id = minha_empresa() order by u.criado_em limit 1;

  perform trava_agenda_unidade(v_u.id);
  if not exists (select 1 from horarios_internos((p_inicio at time zone v_u.fuso_horario)::date,
                                                 p_tipo_carga_id, p_operacao, p_qtd_paletes) h
                  where h.inicio = p_inicio) then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  insert into agendamentos (
    empresa_id, unidade_id, fornecedor_id, tipo_carga_id, operacao, inicio, status,
    fornecedor, qtd_paletes, observacao, origem, criado_por)
  values (
    v_u.empresa_id, v_u.id, v_f.id, p_tipo_carga_id, p_operacao, p_inicio, 'confirmado',
    v_f.nome, p_qtd_paletes, nullif(left(trim(coalesce(p_observacao, '')), 500), ''), 'painel', auth.uid())
  returning codigo into v_codigo;
  return v_codigo;
end $$;

-- Admin edita qualquer um; planejador só os que criou. Só antes da chegada.
create or replace function editar_agendamento_interno(
  p_agendamento   uuid,
  p_inicio        timestamptz,
  p_tipo_carga_id uuid,
  p_qtd_paletes   int,
  p_observacao    text default null
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ag agendamentos;
  v_u  unidades;
begin
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if not (sou('{admin}') or (sou('{planejador}') and v_ag.criado_por = auth.uid())) then
    raise exception 'Sem permissão: você só edita os agendamentos que criou.';
  end if;
  if v_ag.status::text not in ('solicitado', 'confirmado') then
    raise exception 'Este agendamento não pode mais ser alterado.';
  end if;
  if p_qtd_paletes is null or p_qtd_paletes < 1 or p_qtd_paletes > 100 then
    raise exception 'Informe a quantidade de paletes (1 a 100).';
  end if;
  select * into v_u from unidades where id = v_ag.unidade_id;

  perform trava_agenda_unidade(v_u.id);
  if not exists (select 1 from horarios_internos((p_inicio at time zone v_u.fuso_horario)::date,
                                                 p_tipo_carga_id, v_ag.operacao, p_qtd_paletes, v_ag.id) h
                  where h.inicio = p_inicio) then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos
     set inicio = p_inicio, tipo_carga_id = p_tipo_carga_id, qtd_paletes = p_qtd_paletes,
         observacao = nullif(left(trim(coalesce(p_observacao, '')), 500), '')
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
end $$;

create or replace function cancelar_agendamento_interno(p_agendamento uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ag agendamentos;
begin
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if not (sou('{admin}') or (sou('{planejador}') and v_ag.criado_por = auth.uid())) then
    raise exception 'Sem permissão: você só cancela os agendamentos que criou.';
  end if;
  if v_ag.status::text not in ('solicitado', 'confirmado') then
    raise exception 'Este agendamento não pode mais ser cancelado.';
  end if;
  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos set status = 'cancelado' where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
end $$;

revoke execute on function horarios_internos(date, uuid, operacao_t, int, uuid) from public, anon;
revoke execute on function criar_agendamento_interno(uuid, operacao_t, uuid, timestamptz, int, text) from public, anon;
revoke execute on function editar_agendamento_interno(uuid, timestamptz, uuid, int, text) from public, anon;
revoke execute on function cancelar_agendamento_interno(uuid) from public, anon;
grant  execute on function horarios_internos(date, uuid, operacao_t, int, uuid) to authenticated;
grant  execute on function criar_agendamento_interno(uuid, operacao_t, uuid, timestamptz, int, text) to authenticated;
grant  execute on function editar_agendamento_interno(uuid, timestamptz, uuid, int, text) to authenticated;
grant  execute on function cancelar_agendamento_interno(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Fornecedor entra por convite do admin (sem autocadastro)
-- ---------------------------------------------------------------------
revoke execute on function registrar_fornecedor(text, text, text, text) from public, anon, authenticated;

create or replace function convite_publico(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'empresa', e.nome,
           'email', c.email,
           'papel', c.papel,
           'fornecedor', f.nome,
           'situacao', case when c.aceito_em is not null then 'aceito'
                            when c.expira_em < now() then 'expirado'
                            else 'valido' end)
    from convites c
    join empresas e on e.id = c.empresa_id
    left join fornecedores f on f.id = c.fornecedor_id
   where c.token = p_token
$$;
grant execute on function convite_publico(text) to anon, authenticated;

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
  end if;
  return v_c.empresa_id;
end $$;
revoke execute on function aceitar_convite(text, text) from public, anon;
grant  execute on function aceitar_convite(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Ajustes de segurança
-- ---------------------------------------------------------------------
-- Convite de fornecedor só para fornecedor da própria empresa
drop policy if exists equipe_altera on convites;
create policy equipe_altera on convites
  for all to authenticated
  using (empresa_id = minha_empresa() and tenho_papel('{admin}'))
  with check (empresa_id = minha_empresa() and tenho_papel('{admin}')
              and (fornecedor_id is null
                   or exists (select 1 from fornecedores f where f.id = fornecedor_id and f.empresa_id = convites.empresa_id)));

-- Planejador só vê transportadoras e motoristas dos fornecedores dele
drop policy if exists equipe_le on transportadoras;
create policy equipe_le on transportadoras
  for select to authenticated
  using (empresa_id = minha_empresa()
         and (not sou('{planejador}')
              or fornecedor_id in (select f.id from fornecedores f where f.planejador_id = auth.uid())));
drop policy if exists equipe_le on motoristas;
create policy equipe_le on motoristas
  for select to authenticated
  using (empresa_id = minha_empresa()
         and (not sou('{planejador}')
              or exists (select 1 from transportadoras t where t.id = motoristas.transportadora_id)));

-- Arquivos de nota: planejador só os dos fornecedores dele
drop policy if exists "notas: fornecedor e armazém leem" on storage.objects;
create policy "notas: fornecedor e armazém leem" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'notas-fiscais'
    and (   (    (storage.foldername(name))[1] = minha_empresa()::text
             and (not sou('{planejador}')
                  or (storage.foldername(name))[2] in (select f.id::text from fornecedores f
                                                       where f.planejador_id = auth.uid())))
         or (storage.foldername(name))[2] = meu_fornecedor()::text)
  );

-- Fornecedor desativado não agenda nem altera pelo link
create or replace function solicitar_agendamento(
  p_slug              text,
  p_operacao          operacao_t,
  p_tipo_carga_id     uuid,
  p_inicio            timestamptz,
  p_qtd_paletes       int,
  p_transportadora_id uuid  default null,
  p_motorista_id      uuid  default null,
  p_placa             text  default null,
  p_observacao        text  default null,
  p_notas             jsonb default '[]'
)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_u      unidades;
  v_forn   fornecedores;
  v_veic   record;
  v_id     uuid;
  v_codigo text;
begin
  select * into v_u from unidades where slug_publico = p_slug;
  if not found then
    raise exception 'Link de agendamento não encontrado';
  end if;

  select * into v_forn from fornecedores where id = meu_fornecedor();
  if not found or v_forn.empresa_id <> v_u.empresa_id then
    raise exception 'Entre com a conta do seu fornecedor para agendar.';
  end if;
  if not v_forn.ativo then
    raise exception 'Seu cadastro de fornecedor está desativado. Fale com o armazém.';
  end if;

  if p_qtd_paletes is null or p_qtd_paletes < 1 or p_qtd_paletes > 100 then
    raise exception 'Informe a quantidade de paletes (1 a 100).';
  end if;
  if not exists (select 1 from tipos_carga where id = p_tipo_carga_id and unidade_id = v_u.id and ativo) then
    raise exception 'Tipo de carga não encontrado.';
  end if;
  if jsonb_typeof(coalesce(p_notas, '[]')) <> 'array' or jsonb_array_length(coalesce(p_notas, '[]')) > 30 then
    raise exception 'Envie no máximo 30 notas por agendamento.';
  end if;

  select * into v_veic from validar_veiculo(v_forn.id, p_transportadora_id, p_motorista_id, p_placa);

  -- Trava a agenda da unidade e confere janela, grade, antecedência e vaga
  perform trava_agenda_unidade(v_u.id);
  if not exists (
       select 1 from horarios_livres(p_slug, (p_inicio at time zone v_u.fuso_horario)::date,
                                     p_tipo_carga_id, p_operacao, p_qtd_paletes) h
        where h.inicio = p_inicio) then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  insert into agendamentos (
    empresa_id, unidade_id, fornecedor_id, transportadora_id, motorista_id, tipo_carga_id,
    operacao, inicio, status, fornecedor, qtd_paletes, placa, motorista_nome,
    motorista_whatsapp, observacao, origem)
  values (
    v_u.empresa_id, v_u.id, v_forn.id, v_veic.transportadora_id, v_veic.motorista_id, p_tipo_carga_id,
    p_operacao, p_inicio,
    case when v_u.aprovacao_automatica then 'confirmado'::status_agendamento_t
         else 'solicitado'::status_agendamento_t end,
    v_forn.nome, p_qtd_paletes, v_veic.placa, v_veic.motorista_nome,
    v_veic.motorista_whatsapp, left(p_observacao, 500), 'link')
  returning id, codigo into v_id, v_codigo;

  perform inserir_notas(v_id, v_forn.empresa_id, v_forn.id, p_notas);
  return v_codigo;
end $$;

create or replace function completar_agendamento(
  p_agendamento       uuid,
  p_transportadora_id uuid    default null,
  p_motorista_id      uuid    default null,
  p_placa             text    default null,
  p_notas             jsonb   default '[]',
  p_remover_notas     uuid[]  default '{}'
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ag    agendamentos;
  v_veic  record;
begin
  select * into v_ag from agendamentos
   where id = p_agendamento and fornecedor_id = meu_fornecedor()
   for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if not exists (select 1 from fornecedores f where f.id = v_ag.fornecedor_id and f.ativo) then
    raise exception 'Seu cadastro de fornecedor está desativado. Fale com o armazém.';
  end if;
  if v_ag.status not in ('solicitado', 'confirmado') then
    raise exception 'Este agendamento não pode mais ser alterado.';
  end if;

  select * into v_veic from validar_veiculo(v_ag.fornecedor_id, p_transportadora_id, p_motorista_id, p_placa);

  update agendamentos
     set transportadora_id  = v_veic.transportadora_id,
         motorista_id       = v_veic.motorista_id,
         motorista_nome     = v_veic.motorista_nome,
         motorista_whatsapp = v_veic.motorista_whatsapp,
         placa              = v_veic.placa
   where id = v_ag.id;

  -- Já confirmado e o motorista mudou: avisa o novo motorista
  if v_ag.status = 'confirmado' and v_veic.motorista_whatsapp is not null
     and v_veic.motorista_whatsapp is distinct from v_ag.motorista_whatsapp then
    insert into notificacoes (empresa_id, agendamento_id, canal, destino, template)
    values (v_ag.empresa_id, v_ag.id, 'whatsapp', v_veic.motorista_whatsapp, 'agendamento_confirmado');
  end if;

  delete from notas_fiscais
   where agendamento_id = v_ag.id and fornecedor_id = v_ag.fornecedor_id
     and id = any (coalesce(p_remover_notas, '{}'));

  perform inserir_notas(v_ag.id, v_ag.empresa_id, v_ag.fornecedor_id, p_notas);
end $$;


commit;
