-- =====================================================================
-- AgendaDoca · 0005 · Notas fiscais no agendamento
-- O fornecedor anexa o XML da NF-e (dados extraídos automaticamente)
-- ou o PDF (DANFE). O armazém vê o resumo, os itens e baixa o arquivo.
-- Rode depois do 0004.
-- =====================================================================

create table if not exists notas_fiscais (
  id                 uuid primary key default gen_random_uuid(),
  empresa_id         uuid not null references empresas (id) on delete cascade,
  agendamento_id     uuid not null references agendamentos (id) on delete cascade,
  fornecedor_id      uuid references fornecedores (id) on delete set null,
  numero             text,
  serie              text,
  chave              text check (chave is null or chave ~ '^[0-9]{44}$'),
  emitente_nome      text,
  emitente_cnpj      text,
  destinatario_nome  text,
  destinatario_doc   text,
  data_emissao       timestamptz,
  valor_total        numeric(14, 2),
  peso_bruto_kg      numeric(12, 3),
  peso_liquido_kg    numeric(12, 3),
  volumes            int,
  especie            text,
  itens              jsonb not null default '[]' check (jsonb_typeof(itens) = 'array'),
  arquivo_path       text,
  arquivo_tipo       text check (arquivo_tipo is null or arquivo_tipo in ('xml', 'pdf')),
  arquivo_nome       text,
  criado_em          timestamptz not null default now()
);
-- Números de pedido de compra lidos do XML (pode rodar este arquivo de novo: só acrescenta o que falta)
alter table notas_fiscais add column if not exists pedidos text[] not null default '{}';

create index if not exists notas_fiscais_agendamento_idx on notas_fiscais (agendamento_id);
create index if not exists notas_fiscais_pedidos_idx on notas_fiscais using gin (pedidos);
create unique index if not exists notas_fiscais_chave_por_agendamento
  on notas_fiscais (agendamento_id, chave) where chave is not null;

alter table notas_fiscais enable row level security;

drop policy if exists empresa_propria on notas_fiscais;
create policy empresa_propria on notas_fiscais
  for all to authenticated using (empresa_id = minha_empresa()) with check (empresa_id = minha_empresa());

-- O fornecedor só lê as notas dos próprios agendamentos (a inclusão é feita pela função de agendar).
drop policy if exists fornecedor_ve_as_suas on notas_fiscais;
create policy fornecedor_ve_as_suas on notas_fiscais
  for select to authenticated using (fornecedor_id = meu_fornecedor());

-- ---------------------------------------------------------------------
-- Armazenamento dos arquivos (privado)
-- Caminho: <empresa_id>/<fornecedor_id>/<arquivo>
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notas-fiscais', 'notas-fiscais', false, 10485760,
        array['application/pdf', 'text/xml', 'application/xml'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "notas: fornecedor envia" on storage.objects;
create policy "notas: fornecedor envia" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'notas-fiscais'
    and (storage.foldername(name))[1] = empresa_do_fornecedor()::text
    and (storage.foldername(name))[2] = meu_fornecedor()::text
  );

drop policy if exists "notas: fornecedor e armazém leem" on storage.objects;
create policy "notas: fornecedor e armazém leem" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'notas-fiscais'
    and (   (storage.foldername(name))[1] = minha_empresa()::text
         or (storage.foldername(name))[2] = meu_fornecedor()::text)
  );

-- ---------------------------------------------------------------------
-- Agendar agora recebe as notas e grava tudo de uma vez
-- ---------------------------------------------------------------------
drop function if exists solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, text, text, int, text);

create or replace function solicitar_agendamento(
  p_slug           text,
  p_operacao       operacao_t,
  p_tipo_carga_id  uuid,
  p_inicio         timestamptz,
  p_motorista_id   uuid,
  p_placa          text,
  p_nota_fiscal    text  default null,
  p_qtd_paletes    int   default null,
  p_observacao     text  default null,
  p_notas          jsonb default '[]'
)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_u       unidades;
  v_forn    fornecedores;
  v_mot     motoristas;
  v_transp  transportadoras;
  v_placa   text := upper(regexp_replace(coalesce(p_placa, ''), '[^A-Za-z0-9]', '', 'g'));
  v_doca    uuid;
  v_id      uuid;
  v_codigo  text;
  v_prefixo text;
  v_resumo  text;
begin
  select * into v_u from unidades where slug_publico = p_slug;
  if not found then
    raise exception 'Link de agendamento não encontrado';
  end if;

  select * into v_forn from fornecedores where id = meu_fornecedor();
  if not found or v_forn.empresa_id <> v_u.empresa_id then
    raise exception 'Entre com a conta do seu fornecedor para agendar.';
  end if;

  select * into v_mot from motoristas where id = p_motorista_id and ativo;
  if not found then
    raise exception 'Motorista não encontrado.';
  end if;
  select * into v_transp from transportadoras
   where id = v_mot.transportadora_id and fornecedor_id = v_forn.id and ativa;
  if not found then
    raise exception 'Motorista não encontrado.';
  end if;
  if v_transp.bloqueada then
    raise exception 'Transportadora bloqueada por faltas. Fale com o armazém.';
  end if;

  if v_placa !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then
    raise exception 'Placa inválida. Use o formato ABC1234 ou ABC1D23.';
  end if;

  -- Notas: no máximo 30, cada uma com arquivo do próprio fornecedor (ou só o número)
  if jsonb_typeof(coalesce(p_notas, '[]')) <> 'array' or jsonb_array_length(coalesce(p_notas, '[]')) > 30 then
    raise exception 'Envie no máximo 30 notas por agendamento.';
  end if;
  v_prefixo := v_forn.empresa_id::text || '/' || v_forn.id::text || '/';
  if exists (select 1 from jsonb_array_elements(coalesce(p_notas, '[]')) n
              where coalesce(n->>'arquivo_path', '') <> ''
                and left(n->>'arquivo_path', length(v_prefixo)) <> v_prefixo) then
    raise exception 'Arquivo de nota inválido.';
  end if;

  select h.doca_id into v_doca
    from horarios_livres(p_slug, (p_inicio at time zone v_u.fuso_horario)::date, p_tipo_carga_id, p_operacao) h
   where h.inicio = p_inicio
   limit 1;
  if v_doca is null then
    raise exception 'Horário indisponível. Escolha outro.';
  end if;

  -- Resumo dos números para a coluna nota_fiscal (usada nas telas e buscas)
  select nullif(string_agg(distinct nullif(trim(n->>'numero'), ''), ', '), '')
    into v_resumo
    from jsonb_array_elements(coalesce(p_notas, '[]')) n;

  begin
    insert into agendamentos (
      empresa_id, unidade_id, doca_id, fornecedor_id, transportadora_id, motorista_id, tipo_carga_id,
      operacao, inicio, status, fornecedor, nota_fiscal, qtd_paletes, placa, motorista_nome,
      motorista_whatsapp, observacao, origem)
    values (
      v_u.empresa_id, v_u.id, v_doca, v_forn.id, v_transp.id, v_mot.id, p_tipo_carga_id,
      p_operacao, p_inicio,
      case when v_u.aprovacao_automatica then 'confirmado'::status_agendamento_t
           else 'solicitado'::status_agendamento_t end,
      v_forn.nome, left(coalesce(v_resumo, nullif(trim(p_nota_fiscal), '')), 200), p_qtd_paletes, v_placa,
      v_mot.nome, v_mot.whatsapp, p_observacao, 'link')
    returning id, codigo into v_id, v_codigo;
  exception when exclusion_violation then
    raise exception 'Alguém acabou de reservar esse horário. Escolha outro.';
  end;

  insert into notas_fiscais (
    empresa_id, agendamento_id, fornecedor_id, numero, serie, chave, emitente_nome, emitente_cnpj,
    destinatario_nome, destinatario_doc, data_emissao, valor_total, peso_bruto_kg, peso_liquido_kg,
    volumes, especie, pedidos, itens, arquivo_path, arquivo_tipo, arquivo_nome)
  select v_forn.empresa_id, v_id, v_forn.id,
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

  return v_codigo;
end $$;

revoke execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, text, text, int, text, jsonb)
  from public, anon;
grant execute on function solicitar_agendamento(text, operacao_t, uuid, timestamptz, uuid, text, text, int, text, jsonb)
  to authenticated;
