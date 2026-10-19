-- =====================================================================
-- AgendaDoca · 0021 · Recebimento: conferência de documentos e protocolo
--
--   1. Papéis novos: FISCAL (ajusta impostos/documentos e também confere) e
--      ASSISTENTE (lançamento no sistema e endereçamento, o "MIGO").
--      O OPERADOR continua sendo o conferente de cargas.
--   2. Conferência de documentos (COA, pedido do XML x ERP, flags, impostos…):
--      o veículo só é chamado para a doca com os documentos OK
--      (configurável; o admin pode dispensar em caso de urgência).
--      Se houver pendência, fica o motivo registrado para o planejador/fiscal.
--   3. Protocolo de recebimento no sistema: cada etapa carimba hora e responsável
--      (início/fim da descarga, início/fim da conferência, lançamento,
--      endereçamento, identificação e armazenamento).
--
-- Rode uma vez, depois da 0020. O bloco de enums fica fora da transação
-- (o Postgres só deixa usar valor novo depois de confirmado).
-- =====================================================================

alter type papel_t  add value if not exists 'fiscal';
alter type papel_t  add value if not exists 'assistente';
alter type evento_t add value if not exists 'docs_ok';
alter type evento_t add value if not exists 'docs_pendencia';
alter type evento_t add value if not exists 'docs_dispensada';
alter type evento_t add value if not exists 'etapa';

begin;

-- ---------------------------------------------------------------------
-- 1. Configuração da unidade e situação dos documentos no agendamento
-- ---------------------------------------------------------------------
alter table unidades
  add column if not exists conferencia_documental boolean not null default true,
  add column if not exists itens_conferencia text[] not null default array[
    'COA (certificado de análise)',
    'Pedido do XML igual ao pedido do ERP',
    'Flags obrigatórios do pedido',
    'Impostos'
  ];

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'unidades_itens_conferencia_check') then
    alter table unidades add constraint unidades_itens_conferencia_check
      check (cardinality(itens_conferencia) between 1 and 15);
  end if;
end $$;

alter table agendamentos
  add column if not exists docs_status text not null default 'pendente'
    check (docs_status in ('pendente', 'ok', 'pendencia', 'dispensada')),
  add column if not exists docs_em  timestamptz,
  add column if not exists docs_por uuid references usuarios (id) on delete set null;

create index if not exists agendamentos_docs_idx on agendamentos (empresa_id, docs_status) where status = 'chegou';

-- ---------------------------------------------------------------------
-- 2. Tabelas: conferências de documentos e etapas do protocolo
--    (gravadas só pelas funções abaixo)
-- ---------------------------------------------------------------------
create table if not exists conferencias_docs (
  id             uuid primary key default gen_random_uuid(),
  empresa_id     uuid not null references empresas (id) on delete cascade,
  agendamento_id uuid not null,
  resultado      text not null check (resultado in ('ok', 'pendencia')),
  itens          jsonb not null,                 -- [{"item": "...", "ok": true}]
  observacao     text check (observacao is null or length(observacao) <= 500),
  por            uuid references usuarios (id) on delete set null,
  por_nome       text not null,
  em             timestamptz not null default now(),
  foreign key (agendamento_id, empresa_id) references agendamentos (id, empresa_id) on delete cascade
);
create index if not exists conferencias_docs_ag_idx on conferencias_docs (agendamento_id, em desc);

create table if not exists etapas_recebimento (
  id             uuid primary key default gen_random_uuid(),
  empresa_id     uuid not null references empresas (id) on delete cascade,
  agendamento_id uuid not null,
  etapa          text not null check (etapa in (
                   'inicio_descarga', 'fim_descarga', 'inicio_conferencia', 'fim_conferencia',
                   'lancamento', 'enderecamento', 'identificacao', 'armazenamento')),
  em             timestamptz not null,
  por            uuid references usuarios (id) on delete set null,
  responsavel    text not null check (length(responsavel) between 1 and 80),
  criado_em      timestamptz not null default now(),
  unique (agendamento_id, etapa),
  foreign key (agendamento_id, empresa_id) references agendamentos (id, empresa_id) on delete cascade
);
create index if not exists etapas_recebimento_empresa_idx on etapas_recebimento (empresa_id, em desc);

alter table conferencias_docs  enable row level security;
alter table etapas_recebimento enable row level security;

-- Lê quem enxerga o agendamento (o planejador só vê os dos fornecedores dele). Escrita: só pelas funções.
drop policy if exists equipe_le on conferencias_docs;
create policy equipe_le on conferencias_docs for select to authenticated
  using (empresa_id = (select minha_empresa())
         and exists (select 1 from agendamentos a where a.id = conferencias_docs.agendamento_id));
drop policy if exists equipe_le on etapas_recebimento;
create policy equipe_le on etapas_recebimento for select to authenticated
  using (empresa_id = (select minha_empresa())
         and exists (select 1 from agendamentos a where a.id = etapas_recebimento.agendamento_id));

revoke all on conferencias_docs, etapas_recebimento from anon;
revoke insert, update, delete, truncate on conferencias_docs, etapas_recebimento from authenticated;

-- ---------------------------------------------------------------------
-- 3. Regras das etapas (quem faz e o que vem antes)
-- ---------------------------------------------------------------------
create or replace function etapa_papeis(p_etapa text)
returns text[] language sql immutable set search_path = public as $$
  select case p_etapa
    when 'inicio_descarga'    then '{admin,operador}'::text[]
    when 'fim_descarga'       then '{admin,operador}'
    when 'inicio_conferencia' then '{admin,operador}'
    when 'fim_conferencia'    then '{admin,operador}'
    when 'lancamento'         then '{admin,assistente}'
    when 'enderecamento'      then '{admin,assistente}'
    when 'identificacao'      then '{admin,operador,assistente}'
    when 'armazenamento'      then '{admin,operador,assistente}'
  end
$$;

-- Etapa que precisa existir antes (null = só precisa de o veículo estar na doca)
create or replace function etapa_depende(p_etapa text)
returns text language sql immutable set search_path = public as $$
  select case p_etapa
    when 'fim_descarga'    then 'inicio_descarga'
    when 'fim_conferencia' then 'inicio_conferencia'
    when 'lancamento'      then 'fim_conferencia'
    when 'enderecamento'   then 'lancamento'
    when 'identificacao'   then 'lancamento'
    when 'armazenamento'   then 'identificacao'
  end
$$;

create or replace function etapa_nome(p_etapa text)
returns text language sql immutable set search_path = public as $$
  select case p_etapa
    when 'inicio_descarga'    then 'início da descarga'
    when 'fim_descarga'       then 'fim da descarga'
    when 'inicio_conferencia' then 'início da conferência'
    when 'fim_conferencia'    then 'fim da conferência'
    when 'lancamento'         then 'lançamento em sistema'
    when 'enderecamento'      then 'endereçamento'
    when 'identificacao'      then 'identificação'
    when 'armazenamento'      then 'armazenamento'
    else p_etapa
  end
$$;

-- ---------------------------------------------------------------------
-- 4. Conferência de documentos
-- ---------------------------------------------------------------------
create or replace function registrar_conferencia_docs(p_agendamento uuid, p_itens jsonb, p_observacao text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_ag        agendamentos;
  v_lista     text[];
  v_item      text;
  v_snap      jsonb;
  v_problemas text[];
  v_resultado text;
  v_obs       text := nullif(left(trim(coalesce(p_observacao, '')), 500), '');
  v_nome      text;
begin
  if not sou('{admin,operador,fiscal}') then
    raise exception 'Sem permissão: a conferência de documentos é do recebimento (operador), do fiscal ou do administrador.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.operacao::text <> 'descarga' then
    raise exception 'A conferência de documentos vale só para descargas (recebimento).';
  end if;
  if v_ag.status::text not in ('chegou', 'em_doca') then
    raise exception 'A conferência de documentos é feita com o veículo no pátio ou na doca.';
  end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' then
    raise exception 'Itens da conferência inválidos.';
  end if;

  select u.itens_conferencia into v_lista from unidades u where u.id = v_ag.unidade_id;
  -- Todos os itens da lista da unidade precisam ter resposta (sim/não)
  foreach v_item in array v_lista loop
    if not exists (select 1 from jsonb_array_elements(p_itens) e
                    where e->>'item' = v_item and jsonb_typeof(e->'ok') = 'boolean') then
      raise exception 'A lista de conferência mudou ou ficou incompleta. Atualize a página e confira de novo.';
    end if;
  end loop;

  select jsonb_agg(jsonb_build_object(
           'item', t.i,
           'ok', (select (e->>'ok')::boolean from jsonb_array_elements(p_itens) e where e->>'item' = t.i limit 1))
         order by t.ord)
    into v_snap
    from unnest(v_lista) with ordinality as t(i, ord);

  v_problemas := array(select x->>'item' from jsonb_array_elements(v_snap) x where not (x->>'ok')::boolean);
  v_resultado := case when cardinality(v_problemas) = 0 then 'ok' else 'pendencia' end;
  if v_resultado = 'pendencia' and (v_obs is null or length(v_obs) < 3) then
    raise exception 'Descreva a inconsistência para o planejador ou o fiscal ajustarem.';
  end if;

  select nome into v_nome from usuarios where id = auth.uid();
  insert into conferencias_docs (empresa_id, agendamento_id, resultado, itens, observacao, por, por_nome)
  values (v_ag.empresa_id, v_ag.id, v_resultado, v_snap, v_obs, auth.uid(), coalesce(v_nome, 'Usuário'));

  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos set docs_status = v_resultado, docs_em = now(), docs_por = auth.uid() where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);

  insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
  values (v_ag.empresa_id, v_ag.id,
          case v_resultado when 'ok' then 'docs_ok' else 'docs_pendencia' end::text::evento_t,
          (select id from usuarios where id = auth.uid()),
          jsonb_build_object('problemas', to_jsonb(v_problemas), 'observacao', v_obs));
  return v_resultado;
end $$;

-- Admin libera a carga sem a conferência (urgência), com motivo no histórico
create or replace function dispensar_conferencia_docs(p_agendamento uuid, p_motivo text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ag agendamentos;
  v_motivo text := nullif(left(trim(coalesce(p_motivo, '')), 300), '');
begin
  if not sou('{admin}') then
    raise exception 'Sem permissão: só o administrador dispensa a conferência de documentos.';
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.operacao::text <> 'descarga' or v_ag.status::text <> 'chegou' then
    raise exception 'Só dá para dispensar a conferência de uma descarga que está no pátio.';
  end if;
  if v_motivo is null or length(v_motivo) < 3 then
    raise exception 'Informe o motivo para dispensar a conferência.';
  end if;
  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos set docs_status = 'dispensada', docs_em = now(), docs_por = auth.uid() where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
  insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
  values (v_ag.empresa_id, v_ag.id, 'docs_dispensada'::text::evento_t,
          (select id from usuarios where id = auth.uid()), jsonb_build_object('motivo', v_motivo));
end $$;

-- ---------------------------------------------------------------------
-- 5. Etapas do protocolo de recebimento
-- ---------------------------------------------------------------------
create or replace function registrar_etapa(
  p_agendamento uuid, p_etapa text, p_responsavel text default null, p_em timestamptz default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_dep    text;
  v_piso   timestamptz;
  v_em     timestamptz := coalesce(p_em, now());
  v_resp   text;
  v_fuso   text;
begin
  if etapa_papeis(p_etapa) is null then
    raise exception 'Etapa inválida.';
  end if;
  if not sou(etapa_papeis(p_etapa)) then
    raise exception 'Sem permissão: você não registra esta etapa (%).', etapa_nome(p_etapa);
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  if v_ag.operacao::text <> 'descarga' then
    raise exception 'O protocolo de recebimento vale só para descargas.';
  end if;
  if v_ag.status::text not in ('em_doca', 'liberado', 'concluido') then
    raise exception 'O veículo precisa ter sido chamado para a doca para registrar esta etapa.';
  end if;
  if exists (select 1 from etapas_recebimento where agendamento_id = v_ag.id and etapa = p_etapa) then
    raise exception 'Esta etapa já foi registrada (%). Desfaça antes de registrar de novo.', etapa_nome(p_etapa);
  end if;

  v_dep := etapa_depende(p_etapa);
  if v_dep is null then
    v_piso := coalesce(v_ag.em_doca_em, v_ag.chegou_em, v_ag.criado_em);
  else
    select e.em into v_piso from etapas_recebimento e where e.agendamento_id = v_ag.id and e.etapa = v_dep;
    if v_piso is null then
      raise exception 'Antes, registre: %.', etapa_nome(v_dep);
    end if;
  end if;
  if v_em > now() + interval '1 minute' then
    raise exception 'O horário não pode estar no futuro.';
  end if;
  if v_em < v_piso - interval '1 minute' then
    select u.fuso_horario into v_fuso from unidades u where u.id = v_ag.unidade_id;
    raise exception 'O horário não pode ser anterior às % (etapa anterior).',
      to_char(v_piso at time zone coalesce(v_fuso, 'America/Sao_Paulo'), 'HH24:MI');
  end if;

  v_resp := left(coalesce(nullif(trim(coalesce(p_responsavel, '')), ''),
                          (select nome from usuarios where id = auth.uid())), 80);
  if v_resp is null or length(v_resp) < 1 then
    raise exception 'Informe o responsável.';
  end if;

  insert into etapas_recebimento (empresa_id, agendamento_id, etapa, em, por, responsavel)
  values (v_ag.empresa_id, v_ag.id, p_etapa, v_em, auth.uid(), v_resp);

  insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe, ocorrido_em)
  values (v_ag.empresa_id, v_ag.id, 'etapa'::text::evento_t, (select id from usuarios where id = auth.uid()),
          jsonb_build_object('etapa', p_etapa, 'rotulo', etapa_nome(p_etapa), 'responsavel', v_resp), v_em);
end $$;

-- Desfaz o carimbo de uma etapa (engano). Só se nenhuma etapa seguinte depende dela.
create or replace function desfazer_etapa(p_agendamento uuid, p_etapa text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ag agendamentos;
  v_e  etapas_recebimento;
  v_seguinte text;
begin
  if etapa_papeis(p_etapa) is null then
    raise exception 'Etapa inválida.';
  end if;
  if not sou(etapa_papeis(p_etapa)) then
    raise exception 'Sem permissão: você não altera esta etapa (%).', etapa_nome(p_etapa);
  end if;
  select * into v_ag from agendamentos where id = p_agendamento and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Agendamento não encontrado.';
  end if;
  select * into v_e from etapas_recebimento where agendamento_id = v_ag.id and etapa = p_etapa;
  if not found then
    raise exception 'Esta etapa não está registrada.';
  end if;
  -- Quem não é admin só desfaz o que ele mesmo registrou
  if not sou('{admin}') and v_e.por is distinct from auth.uid() then
    raise exception 'Sem permissão: só o administrador ou quem registrou desfaz esta etapa.';
  end if;
  select e.etapa into v_seguinte from etapas_recebimento e
   where e.agendamento_id = v_ag.id and etapa_depende(e.etapa) = p_etapa limit 1;
  if v_seguinte is not null then
    raise exception 'Desfaça antes a etapa seguinte: %.', etapa_nome(v_seguinte);
  end if;
  delete from etapas_recebimento where id = v_e.id;
  insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
  values (v_ag.empresa_id, v_ag.id, 'etapa'::text::evento_t, (select id from usuarios where id = auth.uid()),
          jsonb_build_object('etapa', p_etapa, 'rotulo', etapa_nome(p_etapa), 'desfeita', true,
                             'responsavel', v_e.responsavel));
end $$;

-- ---------------------------------------------------------------------
-- 6. Trava: sem documentos OK não chama para a doca (descargas)
-- ---------------------------------------------------------------------
create or replace function trg_agendamento_valida_status()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_sistema boolean := coalesce(current_setting('agendadoca.sistema', true), '') = '1';
begin
  if new.status = old.status then
    return new;
  end if;
  if not (
       (old.status::text = 'solicitado' and new.status::text in ('confirmado', 'recusado', 'cancelado', 'chegou'))
    or (old.status::text = 'confirmado' and new.status::text in ('chegou', 'cancelado', 'no_show', 'solicitado'))
    or (old.status::text = 'chegou'     and new.status::text in ('em_doca', 'cancelado'))
    or (old.status::text = 'em_doca'    and new.status::text in ('liberado', 'concluido'))
    or (old.status::text = 'liberado'   and new.status::text = 'concluido')
    or (old.status::text = 'no_show'    and new.status::text = 'chegou' and v_sistema)
  ) then
    raise exception 'Mudança de status inválida: % -> %', old.status, new.status;
  end if;
  if old.status::text = 'confirmado' and new.status::text = 'solicitado' and not v_sistema then
    raise exception 'Mudança de status inválida: % -> %', old.status, new.status;
  end if;
  if old.status::text = 'solicitado' and new.status::text = 'confirmado' and new.inicio < now() then
    raise exception using errcode = 'AD004',
      message = 'O horário deste pedido já passou. Recuse o pedido ou peça ao fornecedor para remarcar.';
  end if;
  if new.status::text = 'em_doca' and new.precisa_liberacao then
    raise exception using errcode = 'AD002',
      message = 'Este caminhão chegou sem o agendamento aprovado. Libere a entrada antes de chamar para a doca.';
  end if;
  if old.status::text = 'chegou' and new.status::text = 'em_doca' and new.operacao::text = 'descarga'
     and new.docs_status not in ('ok', 'dispensada')
     and coalesce((select u.conferencia_documental from unidades u where u.id = new.unidade_id), false) then
    raise exception using errcode = 'AD005',
      message = case when new.docs_status = 'pendencia'
        then 'Há pendência nos documentos desta carga. Depois que o planejador ou o fiscal ajustar, confira os documentos de novo antes de chamar para a doca.'
        else 'Confira os documentos da carga (tela Recebimento) antes de chamar para a doca.' end;
  end if;
  return new;
end $$;
revoke execute on function trg_agendamento_valida_status() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. Resumo para os contadores do menu (últimos 7 dias; respeita quem vê o quê)
-- ---------------------------------------------------------------------
create or replace function resumo_recebimento()
returns table (docs int, pendencias int, na_doca int, pos int)
language sql stable set search_path = public as $$
  select
    (count(*) filter (where a.status::text = 'chegou' and a.docs_status = 'pendente'))::int,
    (count(*) filter (where a.status::text = 'chegou' and a.docs_status = 'pendencia'))::int,
    (count(*) filter (where a.status::text = 'em_doca'))::int,
    (count(*) filter (where a.status::text in ('em_doca', 'liberado', 'concluido')
        and exists (select 1 from etapas_recebimento e where e.agendamento_id = a.id and e.etapa = 'fim_conferencia')
        and not exists (select 1 from etapas_recebimento e where e.agendamento_id = a.id and e.etapa = 'armazenamento')))::int
  from agendamentos a
  where a.operacao::text = 'descarga'
    and a.status::text in ('chegou', 'em_doca', 'liberado', 'concluido')
    and a.chegou_em > now() - interval '7 days'
$$;

-- ---------------------------------------------------------------------
-- 8. Permissões das funções
-- ---------------------------------------------------------------------
revoke execute on function registrar_conferencia_docs(uuid, jsonb, text) from public, anon;
revoke execute on function dispensar_conferencia_docs(uuid, text) from public, anon;
revoke execute on function registrar_etapa(uuid, text, text, timestamptz) from public, anon;
revoke execute on function desfazer_etapa(uuid, text) from public, anon;
revoke execute on function resumo_recebimento() from public, anon;
grant  execute on function registrar_conferencia_docs(uuid, jsonb, text) to authenticated;
grant  execute on function dispensar_conferencia_docs(uuid, text) to authenticated;
grant  execute on function registrar_etapa(uuid, text, text, timestamptz) to authenticated;
grant  execute on function desfazer_etapa(uuid, text) to authenticated;
grant  execute on function resumo_recebimento() to authenticated;

commit;
