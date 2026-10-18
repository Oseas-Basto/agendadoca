-- =====================================================================
-- AgendaDoca · 0011 · Portaria: check-in e entradas sem agendamento
--
-- 1. Setores da unidade (Recebimento, Expedição, Administrativo, Manutenção...),
--    cadastrados pelo admin. Toda unidade nova já nasce com os 4 padrões.
-- 2. Entradas sem agendamento: veículo que chegou sem agendar ou outra entrega
--    (correio, prestador, material de escritório...), com o setor de destino.
--    A portaria registra a entrada e a saída.
-- 3. Check-in do agendamento: a portaria registra a chegada e, se o fornecedor
--    não informou, já preenche a placa e o nome do motorista.
--
-- Rode depois do 0010. Pode rodar mais de uma vez.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 0. Correções do 0007 que podem faltar em bancos que rodaram a primeira
--    versão dele (seguro rodar de novo; não desfaz nada dos 0008–0010)
-- ---------------------------------------------------------------------
-- Tudo que aponta para uma unidade precisa ser da mesma empresa da unidade
do $$
declare t text;
begin
  if not exists (select 1 from pg_constraint where conname = 'unidades_id_empresa_key') then
    alter table unidades add constraint unidades_id_empresa_key unique (id, empresa_id);
  end if;
  foreach t in array array['docas', 'bloqueios', 'tipos_carga', 'janelas_unidade', 'agendamentos']
  loop
    if not exists (select 1 from pg_constraint where conname = t || '_unidade_mesma_empresa') then
      execute format(
        'alter table %I add constraint %I foreign key (unidade_id, empresa_id)
           references unidades (id, empresa_id) on delete cascade', t, t || '_unidade_mesma_empresa');
    end if;
  end loop;
end $$;


-- Caminhão atrasado ainda no pátio/doca continua ocupando a vaga
create or replace function vagas_no_periodo(
  p_unidade  uuid,
  p_operacao operacao_t,
  p_inicio   timestamptz,
  p_fim      timestamptz,
  p_ignorar  uuid default null
)
returns int language sql stable security definer set search_path = public as $$
  with u as (
    select case p_operacao when 'descarga' then capacidade_descarga else capacidade_carga end as limite
      from unidades where id = p_unidade
  ),
  -- Quem já está no pátio ou na doca e passou do horário previsto continua ocupando a vaga:
  -- conta como ocupado até pelo menos 30 min a partir de agora (ou até sair)
  ativos as (
    select x.operacao, x.inicio, x.periodo
      from (
        select a.operacao, a.inicio,
               case when a.status in ('chegou', 'em_doca')
                    then tstzrange(a.inicio, greatest(a.fim, now() + interval '30 minutes'), '[)')
                    else a.periodo end as periodo
          from agendamentos a
         where a.unidade_id = p_unidade
           and a.status in ('solicitado', 'confirmado', 'chegou', 'em_doca')
           and a.id is distinct from p_ignorar
           and (a.periodo && tstzrange(p_inicio, p_fim, '[)')
                or (a.status in ('chegou', 'em_doca') and a.fim < p_fim))
      ) x
     where x.periodo && tstzrange(p_inicio, p_fim, '[)')
  ),
  bloq as (
    select b.doca_id, b.inicio, tstzrange(b.inicio, b.fim, '[)') as r
      from bloqueios b
     where b.unidade_id = p_unidade
       and tstzrange(b.inicio, b.fim, '[)') && tstzrange(p_inicio, p_fim, '[)')
  ),
  pontos as (
    select p_inicio as t
    union select inicio from ativos where inicio > p_inicio
    union select inicio from bloq   where inicio > p_inicio
  ),
  calc as (
    select p.t,
      (select count(*) from docas d
        where d.unidade_id = p_unidade and d.ativa
          and not exists (select 1 from bloq b where (b.doca_id is null or b.doca_id = d.id) and b.r @> p.t)
      )::int as docas_total,
      (select count(*) from docas d
        where d.unidade_id = p_unidade and d.ativa and doca_atende(d.operacao, p_operacao)
          and not exists (select 1 from bloq b where (b.doca_id is null or b.doca_id = d.id) and b.r @> p.t)
      )::int as docas_op,
      (select count(*) from ativos a where a.periodo @> p.t)::int                             as ocup_total,
      (select count(*) from ativos a where a.periodo @> p.t and a.operacao = p_operacao)::int as ocup_op
    from pontos p
  )
  select min(least(least(coalesce(u.limite, c.docas_op), c.docas_op) - c.ocup_op,
                   c.docas_total - c.ocup_total))::int
    from calc c cross join u
$$;


-- Doca: só ao chamar; validada; não pode ser apagada de quem já foi chamado
create or replace function trg_agendamento_doca()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_doca  docas;
  v_ocup  agendamentos;
  v_bloq  bloqueios;
begin
  if tg_op = 'UPDATE' and old.doca_id is not null and new.doca_id is null and old.status = 'em_doca' then
    raise exception using errcode = 'AD002', message = 'A doca do caminhão não pode ser apagada.';
  end if;
  if new.doca_id is null then
    if new.status = 'em_doca' then
      raise exception using errcode = 'AD002', message = 'Escolha a doca para chamar o caminhão.';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.doca_id is not distinct from old.doca_id
     and new.status is not distinct from old.status then
    return new;
  end if;

  if new.status <> 'em_doca' then
    if tg_op = 'INSERT' or new.doca_id is distinct from old.doca_id then
      raise exception using errcode = 'AD002',
        message = 'A doca é escolhida pelo operador na hora de chamar o caminhão.';
    end if;
    return new;   -- ex.: em_doca -> concluido mantém a doca no histórico
  end if;

  select * into v_doca from docas where id = new.doca_id;
  if not found or v_doca.unidade_id <> new.unidade_id then
    raise exception using errcode = 'AD002', message = 'Doca inválida para esta unidade.';
  end if;
  if not v_doca.ativa then
    raise exception using errcode = 'AD002', message = format('A %s está desativada.', v_doca.nome);
  end if;
  if not doca_atende(v_doca.operacao, new.operacao) then
    raise exception using errcode = 'AD002',
      message = format('A %s não atende %s.', v_doca.nome,
                       case new.operacao when 'descarga' then 'descarga' else 'carregamento' end);
  end if;

  select * into v_bloq from bloqueios b
   where b.unidade_id = new.unidade_id and (b.doca_id is null or b.doca_id = v_doca.id)
     and now() >= b.inicio and now() < b.fim
   limit 1;
  if found then
    raise exception using errcode = 'AD002',
      message = format('A %s está bloqueada agora%s.', v_doca.nome, coalesce(' (' || v_bloq.motivo || ')', ''));
  end if;

  select * into v_ocup from agendamentos
   where doca_id = new.doca_id and status = 'em_doca' and id <> new.id
   limit 1;
  if found then
    raise exception using errcode = 'AD002',
      message = format('A %s está ocupada pelo caminhão %s (%s).', v_doca.nome, coalesce(v_ocup.placa, '—'), v_ocup.codigo);
  end if;
  return new;
end $$;

-- Eventos e avisos: em_doca guarda a doca e avisa o motorista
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
    when 'no_show'    then 'no_show'   else null end;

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

-- Dispara também quando só a doca muda (troca de doca)
drop trigger if exists agendamento_pos_status on agendamentos;
create trigger agendamento_pos_status
  after insert or update of status, doca_id on agendamentos
  for each row execute function trg_agendamento_pos_status();



-- ---------------------------------------------------------------------
-- 1. Setores
-- ---------------------------------------------------------------------
create table if not exists setores (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  uuid not null references empresas (id) on delete cascade,
  unidade_id  uuid not null,
  nome        text not null check (length(trim(nome)) between 2 and 60),
  ativo       boolean not null default true,
  unique (unidade_id, nome),
  foreign key (unidade_id, empresa_id) references unidades (id, empresa_id) on delete cascade
);

alter table setores enable row level security;
drop policy if exists equipe_le on setores;
create policy equipe_le on setores
  for select to authenticated using (empresa_id = minha_empresa());
drop policy if exists equipe_altera on setores;
create policy equipe_altera on setores
  for all to authenticated
  using (empresa_id = minha_empresa() and tenho_papel('{admin}'))
  with check (empresa_id = minha_empresa() and tenho_papel('{admin}'));
grant select, insert, update, delete on setores to authenticated;

create or replace function trg_unidade_setores_padrao()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into setores (empresa_id, unidade_id, nome)
  select new.empresa_id, new.id, n
    from unnest(array['Recebimento', 'Expedição', 'Administrativo', 'Manutenção']) as n
  on conflict (unidade_id, nome) do nothing;
  return new;
end $$;
drop trigger if exists unidade_setores_padrao on unidades;
create trigger unidade_setores_padrao after insert on unidades
  for each row execute function trg_unidade_setores_padrao();

-- Unidades que já existem e ainda não têm setor
insert into setores (empresa_id, unidade_id, nome)
select u.empresa_id, u.id, n
  from unidades u
 cross join unnest(array['Recebimento', 'Expedição', 'Administrativo', 'Manutenção']) as n
 where not exists (select 1 from setores s where s.unidade_id = u.id)
on conflict (unidade_id, nome) do nothing;

-- ---------------------------------------------------------------------
-- 2. Entradas sem agendamento
-- ---------------------------------------------------------------------
create table if not exists entradas (
  id              uuid primary key default gen_random_uuid(),
  empresa_id      uuid not null references empresas (id) on delete cascade,
  unidade_id      uuid not null,
  setor_id        uuid not null references setores (id),
  tipo            text not null check (tipo in ('veiculo_sem_agendamento', 'outra_entrega')),
  placa           text check (placa is null or placa ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  pessoa_nome     text not null check (length(trim(pessoa_nome)) between 2 and 120),
  empresa_origem  text check (char_length(empresa_origem) <= 120),
  nota_fiscal     text check (char_length(nota_fiscal) <= 60),
  observacao      text check (char_length(observacao) <= 300),
  entrada_em      timestamptz not null default now(),
  saida_em        timestamptz,
  registrado_por  uuid references usuarios (id) on delete set null default auth.uid(),
  saida_por       uuid references usuarios (id) on delete set null,
  foreign key (unidade_id, empresa_id) references unidades (id, empresa_id) on delete cascade
);
create index if not exists entradas_abertas_idx on entradas (unidade_id, entrada_em) where saida_em is null;

alter table entradas enable row level security;
drop policy if exists equipe_le on entradas;
create policy equipe_le on entradas
  for select to authenticated using (empresa_id = minha_empresa());
drop policy if exists equipe_registra on entradas;
create policy equipe_registra on entradas
  for insert to authenticated
  with check (empresa_id = minha_empresa()
              and exists (select 1 from setores s where s.id = setor_id and s.empresa_id = entradas.empresa_id
                                                    and s.unidade_id = entradas.unidade_id and s.ativo));
-- Só cria por aqui; saída é pela função registrar_saida_entrada
revoke all on entradas from authenticated;
grant select on entradas to authenticated;
grant insert (empresa_id, unidade_id, setor_id, tipo, placa, pessoa_nome, empresa_origem, nota_fiscal, observacao)
  on entradas to authenticated;

create or replace function registrar_saida_entrada(p_entrada uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if meu_papel() is null then
    raise exception 'Entre com um usuário da equipe.';
  end if;
  update entradas
     set saida_em = now(), saida_por = auth.uid()
   where id = p_entrada and empresa_id = minha_empresa() and saida_em is null;
  if not found then
    raise exception 'Essa entrada já teve a saída registrada.';
  end if;
end $$;
revoke execute on function registrar_saida_entrada(uuid) from public, anon;
grant  execute on function registrar_saida_entrada(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Check-in do agendamento (completa placa/motorista se faltarem)
-- ---------------------------------------------------------------------

-- Permissões por papel (mesma regra do 0007) + exceção para as funções do sistema
create or replace function trg_agendamento_permissao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_papel papel_t := meu_papel();
begin
  -- Funções do sistema (link público, check-in) não passam por aqui como equipe
  if v_papel is null or current_setting('agendadoca.sistema', true) = '1' then
    return new;
  end if;

  if new.empresa_id is distinct from old.empresa_id or new.unidade_id is distinct from old.unidade_id
     or new.codigo is distinct from old.codigo or new.fornecedor_id is distinct from old.fornecedor_id then
    raise exception 'Sem permissão: não é possível mudar empresa, unidade, código ou fornecedor do agendamento.';
  end if;

  if v_papel = 'portaria' then
    if new.status is not distinct from old.status
       or not (   (old.status = 'confirmado' and new.status in ('chegou', 'no_show'))
               or (old.status = 'em_doca'    and new.status = 'concluido')) then
      raise exception 'Sem permissão: a portaria registra chegada, saída e não comparecimento. Quem chama para a doca é o operador.';
    end if;
    if (to_jsonb(new) - array['status', 'fim', 'periodo'])
       is distinct from (to_jsonb(old) - array['status', 'fim', 'periodo']) then
      raise exception 'Sem permissão: a portaria só altera a situação do agendamento.';
    end if;
  end if;

  return new;
end $$;

create or replace function fazer_checkin(p_agendamento uuid, p_placa text default null, p_motorista_nome text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ag    agendamentos;
  v_placa text := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
begin
  if meu_papel() is null then
    raise exception 'Entre com um usuário da equipe.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.status = 'solicitado' then
    raise exception 'Este agendamento ainda não foi aprovado. Chame o operador.';
  end if;
  if v_ag.status <> 'confirmado' then
    raise exception 'Este caminhão já fez check-in.';
  end if;
  if v_placa is not null and v_placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then
    raise exception 'Placa inválida. Use o formato ABC1234 ou ABC1D23.';
  end if;
  if v_ag.placa is null and v_placa is null then
    raise exception 'Informe a placa do veículo.';
  end if;

  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos
     set status         = 'chegou',
         placa          = coalesce(v_ag.placa, v_placa),
         motorista_nome = coalesce(v_ag.motorista_nome, nullif(left(trim(coalesce(p_motorista_nome, '')), 120), ''))
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
end $$;
revoke execute on function fazer_checkin(uuid, text, text) from public, anon;
grant  execute on function fazer_checkin(uuid, text, text) to authenticated;

commit;
