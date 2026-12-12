-- 0028: cadastro de motoristas da portaria (pedido de Oséas em 12/12/2026).
--
-- Quando o motorista se apresenta e a portaria preenche nome, RG ou CPF e
-- foto no check-in (ou no registro de chegada antecipada), os dados ficam
-- salvos para as próximas entregas: nas visitas seguintes, basta digitar o
-- número do documento para carregar nome e foto. Corrigir o nome ou trocar
-- a foto atualiza o cadastro. O documento continua opcional: sem documento,
-- o check-in funciona como antes e nada é cadastrado.
--
-- Por que uma tabela nova (motoristas_portaria) e não a tabela motoristas
-- que já existe: aquela é o cadastro do link público/portal do fornecedor,
-- amarrado à transportadora e chaveado pelo WhatsApp (obrigatório), sem
-- documento nem foto, e com RLS amplo para a empresa inteira. O cadastro da
-- portaria é por empresa, chaveado pelo documento, guarda foto e precisa de
-- privacidade mais apertada (documento e foto não são para planejador,
-- fiscal nem fornecedor). Misturar os dois afrouxaria as regras do portal
-- e exporia o documento. As duas tabelas coexistem sem se tocar.
--
-- Privacidade: RLS ligado; a lista completa só o admin lê (gestão em
-- Configurações). A portaria não lista o cadastro: só busca pelo documento
-- exato digitado, pela função buscar_motorista_portaria. Ninguém escreve
-- direto na tabela — gravar, editar e excluir é pelas funções abaixo
-- (security definer), que conferem o papel de novo no banco.
--
-- LGPD: a foto do cadastro mora no mesmo bucket 'fotos' e caminho
-- <empresa>/<aaaa-mm>/<uuid>.jpg das fotos de check-in, então valem as
-- policies atuais (portaria/admin enviam; admin/portaria/operador veem).
-- A rotina foi ajustada para nunca apagar a foto que o cadastro ainda usa
-- (nem tratá-la como órfã) e para apagar o cadastro — com a foto, se nada
-- mais a usa — quando o motorista não volta dentro do prazo de guarda
-- (retencao_meses da unidade, o menor entre as unidades da empresa),
-- contado da última utilização.
--
-- A 0025 continua reservada para a PR-A (NF no protocolo); esta migration
-- é independente dela. Rode no SQL Editor do Supabase, uma vez.

-- ---------------------------------------------------------------------
-- 1. Cadastro de motoristas da portaria (por empresa, chave = documento)
-- ---------------------------------------------------------------------
create table if not exists motoristas_portaria (
  id                   uuid primary key default gen_random_uuid(),
  empresa_id           uuid not null references empresas (id) on delete cascade,
  -- RG ou CPF no mesmo campo, guardado só com dígitos
  documento            text not null check (documento ~ '^[0-9]{5,14}$'),
  nome                 text not null check (length(trim(nome)) between 2 and 120),
  foto                 text,
  ultima_utilizacao_em timestamptz not null default now(),
  criado_por           uuid references usuarios (id) on delete set null,
  criado_em            timestamptz not null default now(),
  atualizado_em        timestamptz not null default now(),
  unique (empresa_id, documento)
);
create index if not exists motoristas_portaria_empresa_idx
  on motoristas_portaria (empresa_id, ultima_utilizacao_em desc);

-- A foto precisa estar na pasta da própria empresa (mesma regra do check-in)
create or replace function trg_motorista_portaria_foto()
returns trigger language plpgsql as $$
begin
  if new.foto is not null and not foto_da_empresa(new.foto, new.empresa_id) then
    raise exception 'Foto inválida. Tire a foto de novo.';
  end if;
  return new;
end $$;
drop trigger if exists motorista_portaria_foto on motoristas_portaria;
create trigger motorista_portaria_foto before insert or update of foto on motoristas_portaria
  for each row execute function trg_motorista_portaria_foto();

alter table motoristas_portaria enable row level security;

-- Lista completa só para o admin (gestão). A portaria busca pelo documento
-- exato via buscar_motorista_portaria, sem enumerar o cadastro.
drop policy if exists admin_le on motoristas_portaria;
create policy admin_le on motoristas_portaria
  for select to authenticated
  using (empresa_id = (select minha_empresa()) and (select sou('{admin}')));

-- Só lê pela API (e só admin, pela policy); escrever é pelas funções abaixo
revoke all on motoristas_portaria from anon, authenticated;
grant select on motoristas_portaria to authenticated;

-- ---------------------------------------------------------------------
-- 2. Ajudantes internos
-- ---------------------------------------------------------------------

-- Manda a foto para a fila de exclusão só se nada mais aponta para ela
-- (agendamento, entrada, caso de chegada antecipada ou outro cadastro).
-- Quem apaga de fato é a rotina diária com a chave de serviço.
create or replace function enfileirar_foto_se_orfa(p_empresa uuid, p_foto text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_foto is null or not foto_da_empresa(p_foto, p_empresa) then
    return;
  end if;
  if exists (select 1 from agendamentos a where a.foto_motorista = p_foto)
     or exists (select 1 from entradas e where e.foto = p_foto)
     or exists (select 1 from chegadas_antecipadas c where c.foto = p_foto)
     or exists (select 1 from motoristas_portaria m where m.foto = p_foto) then
    return;
  end if;
  insert into arquivos_apagar (empresa_id, bucket, path) values (p_empresa, 'fotos', p_foto);
end $$;
revoke execute on function enfileirar_foto_se_orfa(uuid, text) from public, anon, authenticated;

-- Grava/atualiza o cadastro a partir do check-in ou da chegada antecipada.
-- Nome e foto já vêm resolvidos por quem chama; foto nova substitui a
-- antiga (que sai do Storage se nada mais a usa).
create or replace function salvar_motorista_portaria(
  p_empresa uuid, p_documento text, p_nome text, p_foto text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_foto_antiga text;
begin
  if p_nome is null then
    return;
  end if;
  select foto into v_foto_antiga from motoristas_portaria
   where empresa_id = p_empresa and documento = p_documento for update;

  insert into motoristas_portaria (empresa_id, documento, nome, foto, ultima_utilizacao_em, criado_por)
  values (p_empresa, p_documento, p_nome, p_foto, now(), auth.uid())
  on conflict (empresa_id, documento) do update
     set nome = excluded.nome,
         foto = coalesce(excluded.foto, motoristas_portaria.foto),
         ultima_utilizacao_em = now(),
         atualizado_em = now();

  if v_foto_antiga is not null and p_foto is not null and v_foto_antiga <> p_foto then
    perform enfileirar_foto_se_orfa(p_empresa, v_foto_antiga);
  end if;
end $$;
revoke execute on function salvar_motorista_portaria(uuid, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Busca pelo documento (portaria/admin): só o cadastro exato digitado
-- ---------------------------------------------------------------------
create or replace function buscar_motorista_portaria(p_documento text)
returns table (nome text, foto text, ultima_utilizacao_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  v_doc text := so_digitos(p_documento);
begin
  if not sou('{portaria,admin}') then
    raise exception 'Sem permissão: a busca de motorista é da portaria.';
  end if;
  if length(v_doc) < 5 then
    return;
  end if;
  return query
    select m.nome, m.foto, m.ultima_utilizacao_em
      from motoristas_portaria m
     where m.empresa_id = minha_empresa() and m.documento = v_doc;
end $$;
revoke execute on function buscar_motorista_portaria(text) from public, anon;
grant  execute on function buscar_motorista_portaria(text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Gestão do cadastro (admin, em Configurações)
-- ---------------------------------------------------------------------
create or replace function editar_motorista_portaria(p_id uuid, p_nome text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_nome text := nullif(left(trim(coalesce(p_nome, '')), 120), '');
begin
  if not sou('{admin}') then
    raise exception 'Sem permissão: só o administrador gerencia o cadastro de motoristas.';
  end if;
  if v_nome is null or length(v_nome) < 2 then
    raise exception 'Informe o nome do motorista.';
  end if;
  update motoristas_portaria
     set nome = v_nome, atualizado_em = now()
   where id = p_id and empresa_id = minha_empresa();
  if not found then
    raise exception 'Motorista não encontrado.';
  end if;
end $$;
revoke execute on function editar_motorista_portaria(uuid, text) from public, anon;
grant  execute on function editar_motorista_portaria(uuid, text) to authenticated;

-- Excluir o cadastro apaga a foto do Storage se nada mais a usa. Se a foto
-- ainda está num agendamento (histórico), ela fica até o prazo de guarda
-- daquele agendamento — excluir o cadastro não apaga o histórico.
create or replace function excluir_motorista_portaria(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_foto text;
begin
  if not sou('{admin}') then
    raise exception 'Sem permissão: só o administrador gerencia o cadastro de motoristas.';
  end if;
  select foto into v_foto from motoristas_portaria
   where id = p_id and empresa_id = minha_empresa() for update;
  if not found then
    raise exception 'Motorista não encontrado.';
  end if;
  delete from motoristas_portaria where id = p_id;
  perform enfileirar_foto_se_orfa(minha_empresa(), v_foto);
end $$;
revoke execute on function excluir_motorista_portaria(uuid) from public, anon;
grant  execute on function excluir_motorista_portaria(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Check-in com documento do motorista (mesma função de 0027, com o
--    cadastro: documento digitado carrega nome/foto salvos e, ao concluir,
--    grava ou atualiza o cadastro com o nome e a foto finais)
-- ---------------------------------------------------------------------
drop function if exists fazer_checkin(uuid, text, text, text, text);
create or replace function fazer_checkin(
  p_agendamento uuid, p_placa text default null, p_motorista_nome text default null,
  p_transportadora text default null, p_foto text default null,
  p_motorista_documento text default null)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_u      unidades;
  v_cad    motoristas_portaria;
  v_placa  text := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_mot    text := nullif(left(trim(coalesce(p_motorista_nome, '')), 120), '');
  v_transp text := nullif(left(trim(coalesce(p_transportadora, '')), 120), '');
  v_foto   text := nullif(p_foto, '');
  v_doc    text := nullif(so_digitos(p_motorista_documento), '');
  v_nome   text;
  v_foto_final text;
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
  if v_doc is not null and length(v_doc) not between 5 and 14 then
    raise exception 'Documento do motorista inválido. Confira o RG ou CPF digitado.';
  end if;
  if v_doc is not null then
    select * into v_cad from motoristas_portaria
     where empresa_id = v_ag.empresa_id and documento = v_doc;
  end if;
  -- Nome e foto finais: o que a portaria informou/corrigiu vence; depois o
  -- cadastro pelo documento; depois o que o fornecedor informou no agendamento
  v_nome := coalesce(v_mot, v_cad.nome, v_ag.motorista_nome);
  if v_nome is null then
    raise exception 'Informe o nome do motorista.';
  end if;
  if v_ag.transportadora_id is null and v_ag.transportadora_nome is null and v_transp is null then
    raise exception 'Informe a transportadora.';
  end if;
  if v_foto is not null and not foto_da_empresa(v_foto, v_ag.empresa_id) then
    raise exception 'Foto inválida. Tire a foto de novo.';
  end if;
  v_foto_final := coalesce(v_foto, v_cad.foto, v_ag.foto_motorista);
  if v_foto_final is null and v_u.foto_obrigatoria then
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
         motorista_nome      = v_nome,
         foto_motorista      = v_foto_final,
         transportadora_nome = case when v_ag.transportadora_id is null
                                    then coalesce(v_ag.transportadora_nome, v_transp)
                                    else v_ag.transportadora_nome end
   where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);

  -- Documento informado: o motorista fica cadastrado (ou atualizado) para
  -- as próximas entregas, com o nome e a foto finais deste check-in
  if v_doc is not null then
    perform salvar_motorista_portaria(v_ag.empresa_id, v_doc, v_nome, v_foto_final);
  end if;
  return v_sem_aprovacao;
end $$;
revoke execute on function fazer_checkin(uuid, text, text, text, text, text) from public, anon;
grant  execute on function fazer_checkin(uuid, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Chegada antecipada com documento (mesma função de 0027, com o mesmo
--    comportamento de cadastro do check-in)
-- ---------------------------------------------------------------------
drop function if exists registrar_chegada_antecipada(uuid, text, text, text, text);
create or replace function registrar_chegada_antecipada(
  p_agendamento uuid, p_placa text default null, p_motorista_nome text default null,
  p_transportadora text default null, p_foto text default null,
  p_motorista_documento text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_ag     agendamentos;
  v_u      unidades;
  v_cad    motoristas_portaria;
  v_placa  text := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_mot    text := nullif(left(trim(coalesce(p_motorista_nome, '')), 120), '');
  v_transp text := nullif(left(trim(coalesce(p_transportadora, '')), 120), '');
  v_foto   text := nullif(p_foto, '');
  v_doc    text := nullif(so_digitos(p_motorista_documento), '');
  v_nome   text;
  v_foto_final text;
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
  if v_doc is not null and length(v_doc) not between 5 and 14 then
    raise exception 'Documento do motorista inválido. Confira o RG ou CPF digitado.';
  end if;
  if v_doc is not null then
    select * into v_cad from motoristas_portaria
     where empresa_id = v_ag.empresa_id and documento = v_doc;
  end if;
  v_nome := coalesce(v_mot, v_cad.nome, v_ag.motorista_nome);
  if v_nome is null then
    raise exception 'Informe o nome do motorista.';
  end if;
  if v_ag.transportadora_id is null and v_ag.transportadora_nome is null and v_transp is null then
    raise exception 'Informe a transportadora.';
  end if;
  if v_foto is not null and not foto_da_empresa(v_foto, v_ag.empresa_id) then
    raise exception 'Foto inválida. Tire a foto de novo.';
  end if;
  v_foto_final := coalesce(v_foto, v_cad.foto, v_ag.foto_motorista);
  if v_foto_final is null and v_u.foto_obrigatoria then
    raise exception 'Tire a foto do motorista antes de registrar a chegada.';
  end if;

  perform set_config('agendadoca.sistema', '1', true);
  -- Completa o que o fornecedor não informou (igual ao check-in), para o
  -- encaixe já cair na portaria com placa, motorista e foto prontos
  update agendamentos
     set placa               = coalesce(v_ag.placa, v_placa),
         motorista_nome      = v_nome,
         foto_motorista      = v_foto_final,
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
    coalesce(v_ag.placa, v_placa), v_nome,
    coalesce(v_ag.transportadora_nome, v_transp), v_foto_final,
    auth.uid())
  returning id into v_caso;

  insert into eventos_agendamento (empresa_id, agendamento_id, tipo, usuario_id, detalhe)
  values (v_ag.empresa_id, v_ag.id, 'chegada_antecipada'::text::evento_t, auth.uid(),
          jsonb_build_object('caso_id', v_caso, 'agendado_para', v_ag.inicio));

  if v_doc is not null then
    perform salvar_motorista_portaria(v_ag.empresa_id, v_doc, v_nome, v_foto_final);
  end if;
  return v_caso;
end $$;
revoke execute on function registrar_chegada_antecipada(uuid, text, text, text, text, text) from public, anon;
grant  execute on function registrar_chegada_antecipada(uuid, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. LGPD: a rotina não apaga a foto que o cadastro ainda usa, e apaga o
--    cadastro sem uso dentro do prazo de guarda (mesma função de 0016,
--    com esses dois ajustes)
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

  -- A foto que o cadastro de motoristas ainda usa não sai do Storage pelo
  -- envelhecimento de um agendamento antigo: ela é a foto atual do motorista
  insert into arquivos_apagar (empresa_id, bucket, path)
  select a.empresa_id, 'fotos', a.foto_motorista
    from agendamentos a join unidades u on u.id = a.unidade_id
   where (v_empresa is null or a.empresa_id = v_empresa)
     and a.foto_motorista is not null
     and foto_da_empresa(a.foto_motorista, a.empresa_id)
     and a.inicio < now() - make_interval(months => u.retencao_meses)
     and not exists (select 1 from motoristas_portaria m where m.foto = a.foto_motorista);
  update agendamentos a
     set motorista_nome = null, motorista_whatsapp = null, foto_motorista = null, observacao = null
    from unidades u
   where u.id = a.unidade_id
     and (v_empresa is null or a.empresa_id = v_empresa)
     and a.inicio < now() - make_interval(months => u.retencao_meses)
     and (a.motorista_nome is not null or a.motorista_whatsapp is not null
          or a.foto_motorista is not null or a.observacao is not null);
  get diagnostics v_n = row_count; v_feitos := v_feitos + v_n;

  -- LGPD: cadastro de motorista sem uso dentro do prazo de guarda é apagado
  -- (prazo contado da última utilização; vale o menor prazo entre as
  -- unidades da empresa). A foto sai junto, se nada mais a usa.
  insert into arquivos_apagar (empresa_id, bucket, path)
  select m.empresa_id, 'fotos', m.foto
    from motoristas_portaria m
   where (v_empresa is null or m.empresa_id = v_empresa)
     and m.foto is not null
     and foto_da_empresa(m.foto, m.empresa_id)
     and m.ultima_utilizacao_em < now() - make_interval(months => (
           select min(u.retencao_meses) from unidades u where u.empresa_id = m.empresa_id))
     and not exists (select 1 from agendamentos a where a.foto_motorista = m.foto)
     and not exists (select 1 from entradas e where e.foto = m.foto)
     and not exists (select 1 from chegadas_antecipadas c where c.foto = m.foto);
  delete from motoristas_portaria m
   where (v_empresa is null or m.empresa_id = v_empresa)
     and m.ultima_utilizacao_em < now() - make_interval(months => (
           select min(u.retencao_meses) from unidades u where u.empresa_id = m.empresa_id));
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

-- Fotos do cadastro (e do caso de chegada antecipada) não são órfãs:
-- mesma função de 0016, reconhecendo essas duas referências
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
       and not exists (select 1 from entradas e where e.foto = o.name)
       and not exists (select 1 from chegadas_antecipadas c where c.foto = o.name)
       and not exists (select 1 from motoristas_portaria m where m.foto = o.name)))
     and (o.bucket_id <> 'ocorrencias' or
           not exists (select 1 from ocorrencia_fotos f where f.path = o.name))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function enfileirar_fotos_orfas() from public, anon, authenticated;
