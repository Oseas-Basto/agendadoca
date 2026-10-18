-- 0016: fotos na portaria, ocorrências de recebimento (com fotos e dossiê) e LGPD
--  * foto do motorista no check-in e de entregadores/visitantes nas entradas sem agendamento
--  * visitante como tipo de entrada
--  * ocorrências: falta, sobra, avaria etc., com itens e fotos; o planejador repassa ao fornecedor
--  * aviso de privacidade e prazo de guarda; dados pessoais antigos são anonimizados
--  * fila de arquivos para apagar do Storage (fotos antigas, notas removidas)
--
-- Rode no SQL Editor do Supabase, em ordem (depois da anterior), uma vez.

begin;

-- ---------------------------------------------------------------------
-- 1. Configurações
-- ---------------------------------------------------------------------
alter table unidades add column if not exists foto_obrigatoria boolean not null default true;
alter table unidades add column if not exists retencao_meses int not null default 12
  check (retencao_meses between 1 and 120);
alter table unidades add column if not exists aviso_privacidade text
  default 'Para a segurança do armazém, registramos nome, placa, foto e horários de entrada e saída. Esses dados são usados só para o controle de acesso e apagados depois do prazo de guarda.'
  check (aviso_privacidade is null or char_length(aviso_privacidade) <= 600);

-- Unicidade composta para amarrar ocorrências ao agendamento da mesma empresa
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'agendamentos_id_empresa_key') then
    alter table agendamentos add constraint agendamentos_id_empresa_key unique (id, empresa_id);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Fotos da portaria
-- ---------------------------------------------------------------------
alter table agendamentos add column if not exists foto_motorista text;
alter table entradas add column if not exists foto text;
alter table entradas add column if not exists anonimizado boolean not null default false;
grant insert (foto) on entradas to authenticated;   -- a tabela usa permissão por coluna
alter table entradas drop constraint if exists entradas_tipo_check;
alter table entradas add constraint entradas_tipo_check
  check (tipo in ('veiculo_sem_agendamento', 'outra_entrega', 'visitante'));

-- Caminho da foto: <empresa>/<aaaa-mm>/<uuid>.jpg
create or replace function foto_da_empresa(p_path text, p_empresa uuid)
returns boolean language sql immutable as $$
  select p_path ~ ('^' || p_empresa::text || '/[0-9]{4}-[0-9]{2}/[0-9a-f-]{36}\.jpg$')
$$;

create or replace function trg_entrada_foto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.foto is not null and not foto_da_empresa(new.foto, new.empresa_id) then
    raise exception 'Foto inválida. Tire a foto de novo.';
  end if;
  if tg_op = 'INSERT' and new.foto is null
     and (select foto_obrigatoria from unidades where id = new.unidade_id) then
    raise exception 'Tire a foto da pessoa antes de registrar a entrada.';
  end if;
  return new;
end $$;
drop trigger if exists entrada_foto on entradas;
create trigger entrada_foto before insert or update of foto on entradas
  for each row execute function trg_entrada_foto();

-- A foto do motorista precisa estar na pasta da própria empresa (vale para qualquer gravação, não só o check-in)
create or replace function trg_agendamento_foto()
returns trigger language plpgsql as $$
begin
  if new.foto_motorista is not null and not foto_da_empresa(new.foto_motorista, new.empresa_id) then
    raise exception 'Foto inválida. Tire a foto de novo.';
  end if;
  return new;
end $$;
drop trigger if exists agendamento_foto on agendamentos;
create trigger agendamento_foto before insert or update of foto_motorista on agendamentos
  for each row execute function trg_agendamento_foto();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', false, 3145728, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "fotos: portaria envia" on storage.objects;
create policy "fotos: portaria envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos'
              and (storage.foldername(name))[1] = (select minha_empresa())::text
              and (select sou('{admin,portaria}')));
drop policy if exists "fotos: equipe vê" on storage.objects;
create policy "fotos: equipe vê" on storage.objects for select to authenticated
  using (bucket_id = 'fotos'
         and (storage.foldername(name))[1] = (select minha_empresa())::text
         and (select sou('{admin,portaria,operador}')));

-- Check-in com foto do motorista
drop function if exists fazer_checkin(uuid, text, text, text);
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
  if v_foto is null and v_u.foto_obrigatoria then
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

create or replace function trg_agendamento_valida_status()
returns trigger language plpgsql as $$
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
  return new;
end $$;

create or replace function trg_agendamento_capacidade()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status not in ('solicitado', 'confirmado', 'chegou', 'em_doca') then
    return new;
  end if;
  -- O caminhão já está no portão (chegou atrasado depois de marcado como "não compareceu")
  if tg_op = 'UPDATE' and old.status::text = 'no_show' and new.status::text = 'chegou' then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.status in ('solicitado', 'confirmado', 'chegou', 'em_doca')
     and new.inicio = old.inicio and new.fim = old.fim
     and new.operacao = old.operacao and new.unidade_id = old.unidade_id then
    return new;
  end if;

  perform trava_agenda_unidade(new.unidade_id);
  if coalesce(vagas_no_periodo(new.unidade_id, new.operacao, new.inicio, new.fim, new.id), 0) <= 0 then
    raise exception using errcode = 'AD001', message = 'Esse horário está lotado. Escolha outro.';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 3. Fila de arquivos para apagar do Storage (o app apaga com a chave de serviço)
-- ---------------------------------------------------------------------
create table if not exists arquivos_apagar (
  id         bigserial primary key,
  empresa_id uuid not null,
  bucket     text not null,
  path       text not null,
  criado_em  timestamptz not null default now(),
  -- só apaga arquivo dentro da pasta da própria empresa
  check (bucket in ('fotos', 'ocorrencias', 'notas-fiscais') and path like empresa_id::text || '/%')
);
alter table arquivos_apagar enable row level security;   -- sem políticas: só o sistema mexe
revoke all on arquivos_apagar from anon, authenticated;

create or replace function trg_nota_apagada()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.arquivo_path is not null and old.arquivo_path like old.empresa_id::text || '/%' then
    insert into arquivos_apagar (empresa_id, bucket, path) values (old.empresa_id, 'notas-fiscais', old.arquivo_path);
  end if;
  return old;
end $$;
drop trigger if exists nota_apagada on notas_fiscais;
create trigger nota_apagada after delete on notas_fiscais for each row execute function trg_nota_apagada();

-- ---------------------------------------------------------------------
-- 4. Ocorrências de recebimento
-- ---------------------------------------------------------------------
create sequence if not exists ocorrencia_numero_seq start 1001;

create table if not exists ocorrencias (
  id             uuid primary key default gen_random_uuid(),
  codigo         text not null unique default ('OC-' || nextval('ocorrencia_numero_seq')),
  empresa_id     uuid not null references empresas (id) on delete cascade,
  unidade_id     uuid not null,
  agendamento_id uuid,
  fornecedor_id  uuid,
  fornecedor     text,
  nota_fiscal    text check (nota_fiscal is null or char_length(nota_fiscal) <= 200),
  resumo         text check (resumo is null or char_length(resumo) <= 2000),
  status         text not null default 'rascunho'
                 check (status in ('rascunho', 'pendente', 'enviada', 'encerrada', 'cancelada')),
  criado_por     uuid references usuarios (id) on delete set null,
  criado_em      timestamptz not null default now(),
  concluida_em   timestamptz,
  enviada_em     timestamptz,
  enviada_por    uuid references usuarios (id) on delete set null,
  encerrada_em   timestamptz,
  observacao_planejador text check (observacao_planejador is null or char_length(observacao_planejador) <= 2000),
  foreign key (unidade_id, empresa_id) references unidades (id, empresa_id) on delete cascade,
  foreign key (agendamento_id, empresa_id) references agendamentos (id, empresa_id),
  foreign key (fornecedor_id, empresa_id) references fornecedores (id, empresa_id)
);
create index if not exists ocorrencias_empresa_idx on ocorrencias (empresa_id, criado_em desc);
create index if not exists ocorrencias_fornecedor_idx on ocorrencias (fornecedor_id);
create index if not exists ocorrencias_agendamento_idx on ocorrencias (agendamento_id);

create table if not exists ocorrencia_itens (
  id             uuid primary key default gen_random_uuid(),
  ocorrencia_id  uuid not null references ocorrencias (id) on delete cascade,
  empresa_id     uuid not null references empresas (id) on delete cascade,
  tipo           text not null check (tipo in ('falta', 'sobra', 'avaria', 'produto_errado', 'validade',
                                               'embalagem', 'documentacao', 'outro')),
  produto        text not null check (char_length(trim(produto)) between 1 and 200),
  quantidade     numeric check (quantidade is null or (quantidade >= 0 and quantidade <= 100000000)),
  unidade_medida text check (unidade_medida is null or char_length(unidade_medida) <= 20),
  descricao      text check (descricao is null or char_length(descricao) <= 1000),
  criado_em      timestamptz not null default now()
);
create index if not exists ocorrencia_itens_idx on ocorrencia_itens (ocorrencia_id);

create table if not exists ocorrencia_fotos (
  id            uuid primary key default gen_random_uuid(),
  ocorrencia_id uuid not null references ocorrencias (id) on delete cascade,
  empresa_id    uuid not null references empresas (id) on delete cascade,
  path          text not null,
  legenda       text check (legenda is null or char_length(legenda) <= 200),
  criado_em     timestamptz not null default now()
);
create index if not exists ocorrencia_fotos_idx on ocorrencia_fotos (ocorrencia_id);

-- Fornecedor e unidade vêm do agendamento; editar só no rascunho
create or replace function trg_ocorrencia_prepara()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_ag agendamentos;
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
    new.fornecedor_id := v_ag.fornecedor_id;
    new.fornecedor    := v_ag.fornecedor;
    new.unidade_id    := v_ag.unidade_id;
    new.nota_fiscal   := coalesce(nullif(trim(new.nota_fiscal), ''), v_ag.nota_fiscal);
  end if;
  if new.fornecedor_id is not null and new.fornecedor is null then
    new.fornecedor := (select nome from fornecedores where id = new.fornecedor_id);
  end if;
  return new;
end $$;
drop trigger if exists ocorrencia_prepara on ocorrencias;
create trigger ocorrencia_prepara before insert or update on ocorrencias
  for each row execute function trg_ocorrencia_prepara();

alter table ocorrencias enable row level security;
alter table ocorrencia_itens enable row level security;
alter table ocorrencia_fotos enable row level security;

-- Quem vê: admin e operador (todas da empresa), planejador (dos fornecedores dele). Portaria não.
drop policy if exists equipe_le on ocorrencias;
create policy equipe_le on ocorrencias for select to authenticated
  using (empresa_id = (select minha_empresa())
         and ((select sou('{admin,operador}'))
              or ((select sou('{planejador}'))
                  and status <> 'rascunho'
                  and fornecedor_id in (select f.id from fornecedores f where f.planejador_id = (select auth.uid())))));
-- Quem registra: admin e operador
drop policy if exists equipe_cria on ocorrencias;
create policy equipe_cria on ocorrencias for insert to authenticated
  with check (empresa_id = (select minha_empresa()) and (select sou('{admin,operador}')));
drop policy if exists equipe_edita on ocorrencias;
create policy equipe_edita on ocorrencias for update to authenticated
  using (empresa_id = (select minha_empresa()) and (select sou('{admin,operador}')) and status = 'rascunho')
  with check (empresa_id = (select minha_empresa()) and status = 'rascunho');

drop policy if exists equipe_le on ocorrencia_itens;
create policy equipe_le on ocorrencia_itens for select to authenticated
  using (exists (select 1 from ocorrencias o where o.id = ocorrencia_itens.ocorrencia_id));
drop policy if exists equipe_altera on ocorrencia_itens;
create policy equipe_altera on ocorrencia_itens for all to authenticated
  using (empresa_id = (select minha_empresa()) and (select sou('{admin,operador}'))
         and exists (select 1 from ocorrencias o where o.id = ocorrencia_itens.ocorrencia_id and o.status = 'rascunho'))
  with check (empresa_id = (select minha_empresa()) and (select sou('{admin,operador}'))
              and exists (select 1 from ocorrencias o
                           where o.id = ocorrencia_itens.ocorrencia_id and o.status = 'rascunho'
                             and o.empresa_id = ocorrencia_itens.empresa_id));

drop policy if exists equipe_le on ocorrencia_fotos;
create policy equipe_le on ocorrencia_fotos for select to authenticated
  using (exists (select 1 from ocorrencias o where o.id = ocorrencia_fotos.ocorrencia_id));
drop policy if exists equipe_altera on ocorrencia_fotos;
create policy equipe_altera on ocorrencia_fotos for all to authenticated
  using (empresa_id = (select minha_empresa()) and (select sou('{admin,operador}'))
         and exists (select 1 from ocorrencias o where o.id = ocorrencia_fotos.ocorrencia_id and o.status = 'rascunho'))
  with check (empresa_id = (select minha_empresa()) and (select sou('{admin,operador}'))
              and path ~ ('^' || empresa_id::text || '/' || ocorrencia_id::text || '/[0-9a-f-]{36}\.jpg$')
              and exists (select 1 from ocorrencias o
                           where o.id = ocorrencia_fotos.ocorrencia_id and o.status = 'rascunho'
                             and o.empresa_id = ocorrencia_fotos.empresa_id));

create or replace function trg_ocorrencia_foto_apagada()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.path like old.empresa_id::text || '/%' then
    insert into arquivos_apagar (empresa_id, bucket, path) values (old.empresa_id, 'ocorrencias', old.path);
  end if;
  return old;
end $$;
drop trigger if exists ocorrencia_foto_apagada on ocorrencia_fotos;
create trigger ocorrencia_foto_apagada after delete on ocorrencia_fotos
  for each row execute function trg_ocorrencia_foto_apagada();

-- Fotos das ocorrências: <empresa>/<ocorrência>/<uuid>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ocorrencias', 'ocorrencias', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "ocorrencias: equipe envia" on storage.objects;
create policy "ocorrencias: equipe envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'ocorrencias'
              and (storage.foldername(name))[1] = (select minha_empresa())::text
              and (select sou('{admin,operador}'))
              and exists (select 1 from ocorrencias o
                           where o.id::text = (storage.foldername(name))[2] and o.status = 'rascunho'));
drop policy if exists "ocorrencias: quem vê a ocorrência vê as fotos" on storage.objects;
create policy "ocorrencias: quem vê a ocorrência vê as fotos" on storage.objects for select to authenticated
  using (bucket_id = 'ocorrencias'
         and (storage.foldername(name))[1] = (select minha_empresa())::text
         and exists (select 1 from ocorrencias o where o.id::text = (storage.foldername(name))[2]));

-- Mudanças de situação da ocorrência
--   rascunho → pendente  (operador/admin concluem: dossiê vai para o planejador)
--   pendente → enviada   (planejador/admin repassam ao fornecedor)
--   pendente/enviada → encerrada (admin/planejador)   ·   rascunho → cancelada (admin/operador)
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
      raise exception 'Escolha o fornecedor ou o agendamento da ocorrência.';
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
revoke execute on function mudar_ocorrencia(uuid, text, text) from public, anon;
grant  execute on function mudar_ocorrencia(uuid, text, text) to authenticated;

-- Mudança de situação só por mudar_ocorrencia: a política de edição exige status 'rascunho' antes e depois.

-- ---------------------------------------------------------------------
-- 5. Rotina: + LGPD (anonimiza dados pessoais depois do prazo de guarda)
-- ---------------------------------------------------------------------
create or replace function rodar_rotina()
returns int language plpgsql security definer set search_path = public as $$
declare
  v_empresa uuid := minha_empresa();
  v_feitos  int := 0;
  v_n       int;
  r         record;
begin
  if auth.uid() is not null then
    if v_empresa is null then
      return 0;
    end if;
    update unidades set rotina_em = now()
     where empresa_id = v_empresa and (rotina_em is null or rotina_em < now() - interval '5 minutes');
    if not found then
      return 0;
    end if;
  end if;

  perform set_config('agendadoca.sistema', '1', true);

  -- Não compareceu
  update agendamentos a set status = 'no_show'
    from unidades u
   where u.id = a.unidade_id
     and (v_empresa is null or a.empresa_id = v_empresa)
     and a.status::text = 'confirmado'
     and a.fim + make_interval(mins => u.tolerancia_no_show_min) < now();
  get diagnostics v_n = row_count; v_feitos := v_feitos + v_n;

  -- Pedido vencido sem aprovação (mesma tolerância do "não compareceu", para quem chega atrasado)
  update agendamentos a set status = 'cancelado', motivo_recusa = 'Expirou sem aprovação'
    from unidades u
   where u.id = a.unidade_id
     and (v_empresa is null or a.empresa_id = v_empresa)
     and a.status::text = 'solicitado'
     and a.fim + make_interval(mins => u.tolerancia_no_show_min) < now();
  get diagnostics v_n = row_count; v_feitos := v_feitos + v_n;

  -- Estadia excedida (uma vez por agendamento)
  for r in
    select a.id, a.empresa_id, a.chegou_em, u.limite_espera_min
      from agendamentos a join unidades u on u.id = a.unidade_id
     where (v_empresa is null or a.empresa_id = v_empresa)
       and a.status::text in ('chegou', 'em_doca', 'liberado')
       and a.chegou_em < now() - make_interval(mins => u.limite_espera_min)
       and not exists (select 1 from eventos_agendamento e
                        where e.agendamento_id = a.id and e.tipo::text = 'estadia_excedida')
  loop
    insert into eventos_agendamento (empresa_id, agendamento_id, tipo, detalhe)
    values (r.empresa_id, r.id, 'estadia_excedida'::text::evento_t,
            jsonb_build_object('limite_min', r.limite_espera_min, 'chegou_em', r.chegou_em));
    v_feitos := v_feitos + 1;
  end loop;

  -- LGPD: depois do prazo de guarda, apaga foto e dados pessoais (mantém placa, horários e números)
  insert into arquivos_apagar (empresa_id, bucket, path)
  select e.empresa_id, 'fotos', e.foto
    from entradas e join unidades u on u.id = e.unidade_id
   where (v_empresa is null or e.empresa_id = v_empresa)
     and not e.anonimizado and e.foto is not null
     and foto_da_empresa(e.foto, e.empresa_id)
     and e.entrada_em < now() - make_interval(months => u.retencao_meses);
  update entradas e
     set pessoa_nome = '(dados apagados)', foto = null, anonimizado = true, observacao = null
    from unidades u
   where u.id = e.unidade_id
     and (v_empresa is null or e.empresa_id = v_empresa)
     and not e.anonimizado
     and e.entrada_em < now() - make_interval(months => u.retencao_meses);
  get diagnostics v_n = row_count; v_feitos := v_feitos + v_n;

  insert into arquivos_apagar (empresa_id, bucket, path)
  select a.empresa_id, 'fotos', a.foto_motorista
    from agendamentos a join unidades u on u.id = a.unidade_id
   where (v_empresa is null or a.empresa_id = v_empresa)
     and a.foto_motorista is not null
     and foto_da_empresa(a.foto_motorista, a.empresa_id)
     and a.inicio < now() - make_interval(months => u.retencao_meses);
  update agendamentos a
     set motorista_nome = null, motorista_whatsapp = null, foto_motorista = null, observacao = null
    from unidades u
   where u.id = a.unidade_id
     and (v_empresa is null or a.empresa_id = v_empresa)
     and a.inicio < now() - make_interval(months => u.retencao_meses)
     and (a.motorista_nome is not null or a.motorista_whatsapp is not null
          or a.foto_motorista is not null or a.observacao is not null);
  get diagnostics v_n = row_count; v_feitos := v_feitos + v_n;

  -- Telefones guardados na fila de mensagens
  update notificacoes n set destino = '(apagado)'
    from unidades u
   where u.empresa_id = n.empresa_id
     and (v_empresa is null or n.empresa_id = v_empresa)
     and n.destino <> '(apagado)'
     and n.criado_em < now() - make_interval(months => u.retencao_meses);

  perform set_config('agendadoca.sistema', '', true);
  return v_feitos;
end $$;
revoke execute on function rodar_rotina() from public, anon;
grant  execute on function rodar_rotina() to authenticated;

-- Fotos enviadas que nunca foram usadas (formulário abandonado, "tirar outra"):
-- chamada pela rotina diária com a chave de serviço; entra na fila depois de 24 h
create or replace function enfileirar_fotos_orfas()
returns int language plpgsql security definer set search_path = public, storage as $$
declare v_n int;
begin
  insert into arquivos_apagar (empresa_id, bucket, path)
  select (storage.foldername(o.name))[1]::uuid, o.bucket_id, o.name
    from storage.objects o
   where o.bucket_id in ('fotos', 'ocorrencias')
     and o.created_at < now() - interval '24 hours'
     and (storage.foldername(o.name))[1] ~ '^[0-9a-f-]{36}$'
     and not exists (select 1 from arquivos_apagar x where x.bucket = o.bucket_id and x.path = o.name)
     and (o.bucket_id <> 'fotos' or (
           not exists (select 1 from agendamentos a where a.foto_motorista = o.name)
       and not exists (select 1 from entradas e where e.foto = o.name)))
     and (o.bucket_id <> 'ocorrencias' or
           not exists (select 1 from ocorrencia_fotos f where f.path = o.name))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function enfileirar_fotos_orfas() from public, anon, authenticated;

-- Aviso de privacidade no link do fornecedor
create or replace function unidade_publica(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'nome', u.nome,
           'antecedencia_min_h', u.antecedencia_min_h,
           'aprovacao_automatica', u.aprovacao_automatica,
           'aviso_chegada', case when u.aviso_chegada_ativo then nullif(trim(u.aviso_chegada), '') end,
           'aviso_privacidade', nullif(trim(u.aviso_privacidade), ''),
           'tem_horario', exists (select 1 from janelas_unidade j where j.unidade_id = u.id),
           'aceita_descarga', coalesce(u.capacidade_descarga, 1) > 0
               and exists (select 1 from docas d where d.unidade_id = u.id and d.ativa and doca_atende(d.operacao, 'descarga')),
           'aceita_carga', coalesce(u.capacidade_carga, 1) > 0
               and exists (select 1 from docas d where d.unidade_id = u.id and d.ativa and doca_atende(d.operacao, 'carga')),
           'tipos', coalesce((
             select jsonb_agg(jsonb_build_object('id', t.id, 'nome', t.nome, 'duracao_min', t.duracao_min,
                                                 'minutos_por_palete', t.minutos_por_palete)
                              order by t.duracao_min, t.nome)
               from tipos_carga t
              where t.unidade_id = u.id and t.ativo), '[]'::jsonb))
    from unidades u
   where u.slug_publico = p_slug
$$;

commit;
