-- =====================================================================
-- AgendaDoca · 0009 · Agendar primeiro, completar depois + aviso de chegada
--
-- 1. Quantidade de paletes obrigatória em qualquer tipo de carga (1 a 100).
-- 2. Transportadora, motorista e placa ficam opcionais no agendamento.
--    O fornecedor completa depois (e anexa XML/PDF) em "Meus agendamentos",
--    enquanto o agendamento estiver solicitado ou confirmado.
-- 3. Aviso mostrado junto do código ("Chegar com 30 minutos de antecedência."),
--    que o admin edita ou desativa em Configurações.
--
-- Rode depois do 0008. Pode rodar mais de uma vez.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. Aviso de chegada
-- ---------------------------------------------------------------------
alter table unidades add column if not exists aviso_chegada text
  default 'Chegar com 30 minutos de antecedência.' check (char_length(aviso_chegada) <= 300);
alter table unidades add column if not exists aviso_chegada_ativo boolean not null default true;

create or replace function unidade_publica(p_slug text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'nome', u.nome,
           'antecedencia_min_h', u.antecedencia_min_h,
           'aviso_chegada', case when u.aviso_chegada_ativo then nullif(trim(u.aviso_chegada), '') end,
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
grant execute on function unidade_publica(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Funções internas (não ficam expostas na API)
-- ---------------------------------------------------------------------

-- Confere transportadora/motorista/placa do fornecedor. Tudo opcional:
-- motorista define a transportadora; placa, se vier, precisa ser válida.
create or replace function validar_veiculo(
  p_fornecedor        uuid,
  p_transportadora_id uuid,
  p_motorista_id      uuid,
  p_placa             text,
  out transportadora_id  uuid,
  out motorista_id       uuid,
  out motorista_nome     text,
  out motorista_whatsapp text,
  out placa              text
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_mot    motoristas;
  v_transp transportadoras;
begin
  placa := nullif(upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g')), '');
  if placa is not null and placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then
    raise exception 'Placa inválida. Use o formato ABC1234 ou ABC1D23.';
  end if;

  if p_motorista_id is not null then
    select * into v_mot from motoristas where id = p_motorista_id and ativo;
    if not found then
      raise exception 'Motorista não encontrado.';
    end if;
    if p_transportadora_id is not null and p_transportadora_id <> v_mot.transportadora_id then
      raise exception 'O motorista não é dessa transportadora.';
    end if;
    motorista_id       := v_mot.id;
    motorista_nome     := v_mot.nome;
    motorista_whatsapp := v_mot.whatsapp;
  end if;

  if coalesce(v_mot.transportadora_id, p_transportadora_id) is not null then
    select * into v_transp from transportadoras
     where id = coalesce(v_mot.transportadora_id, p_transportadora_id) and fornecedor_id = p_fornecedor and ativa;
    if not found then
      raise exception 'Transportadora não encontrada.';
    end if;
    if v_transp.bloqueada then
      raise exception 'Transportadora bloqueada por faltas. Fale com o armazém.';
    end if;
    transportadora_id := v_transp.id;
  end if;
end $$;

-- Grava notas fiscais de um agendamento (arquivos sempre da pasta do próprio fornecedor)
create or replace function inserir_notas(p_agendamento uuid, p_empresa uuid, p_fornecedor uuid, p_notas jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_prefixo text := p_empresa::text || '/' || p_fornecedor::text || '/';
begin
  if jsonb_typeof(coalesce(p_notas, '[]')) <> 'array' then
    raise exception 'Notas inválidas.';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_notas, '[]')) n
              where coalesce(n->>'arquivo_path', '') <> ''
                and left(n->>'arquivo_path', length(v_prefixo)) <> v_prefixo) then
    raise exception 'Arquivo de nota inválido.';
  end if;

  insert into notas_fiscais (
    empresa_id, agendamento_id, fornecedor_id, numero, serie, chave, emitente_nome, emitente_cnpj,
    destinatario_nome, destinatario_doc, data_emissao, valor_total, peso_bruto_kg, peso_liquido_kg,
    volumes, especie, pedidos, itens, arquivo_path, arquivo_tipo, arquivo_nome)
  select p_empresa, p_agendamento, p_fornecedor,
         left(nullif(trim(n.numero), ''), 20), left(nullif(trim(n.serie), ''), 5),
         case when n.chave ~ '^[0-9]{44}$' then n.chave end,
         left(n.emitente_nome, 120), left(n.emitente_cnpj, 20),
         left(n.destinatario_nome, 120), left(n.destinatario_doc, 20),
         n.data_emissao, n.valor_total, n.peso_bruto_kg, n.peso_liquido_kg,
         n.volumes, left(n.especie, 40),
         coalesce((select array_agg(left(trim(p), 60)) from unnest(n.pedidos[1:20]) p where trim(p) <> ''), '{}'),
         case when jsonb_typeof(n.itens) = 'array' and jsonb_array_length(n.itens) <= 500 then n.itens else '[]' end,
         nullif(n.arquivo_path, ''),
         case when n.arquivo_tipo in ('xml', 'pdf') then n.arquivo_tipo end,
         left(n.arquivo_nome, 200)
    from jsonb_to_recordset(coalesce(p_notas, '[]')) as n(
           numero text, serie text, chave text, emitente_nome text, emitente_cnpj text,
           destinatario_nome text, destinatario_doc text, data_emissao timestamptz,
           valor_total numeric, peso_bruto_kg numeric, peso_liquido_kg numeric,
           volumes int, especie text, pedidos text[], itens jsonb, arquivo_path text, arquivo_tipo text, arquivo_nome text)
  on conflict do nothing;   -- mesma chave repetida no agendamento entra uma vez só

  if (select count(*) from notas_fiscais where agendamento_id = p_agendamento) > 30 then
    raise exception 'No máximo 30 notas por agendamento.';
  end if;

  -- Resumo dos números para a coluna nota_fiscal (usada nas telas e buscas)
  update agendamentos a
     set nota_fiscal = (select left(string_agg(distinct n.numero, ', '), 200)
                          from notas_fiscais n where n.agendamento_id = a.id and n.numero is not null)
   where a.id = p_agendamento;
end $$;

revoke execute on function validar_veiculo(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke execute on function inserir_notas(uuid, uuid, uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Agendar (nova assinatura: paletes obrigatório, veículo opcional)
-- ---------------------------------------------------------------------
drop function if exists solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, text, text, int, text, jsonb);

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

revoke execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, int, uuid, uuid, text, text, jsonb)
  from public, anon;
grant  execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, int, uuid, uuid, text, text, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------
-- 4. Fornecedor completa o agendamento depois
--    (veículo e notas; horário, tipo e paletes não mudam por aqui)
-- ---------------------------------------------------------------------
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

revoke execute on function completar_agendamento(uuid, uuid, uuid, text, jsonb, uuid[]) from public, anon;
grant  execute on function completar_agendamento(uuid, uuid, uuid, text, jsonb, uuid[]) to authenticated;

commit;
