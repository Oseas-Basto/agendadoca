-- 0020: antecedência mínima padrão de 24 h para agendar pelo link
-- Rode no SQL Editor do Supabase, em ordem (depois da 0019), uma vez.

begin;

alter table unidades alter column antecedencia_min_h set default 24;

-- Unidades existentes passam a exigir 24 h (o admin pode mudar em Configurações › Link e regras)
update unidades set antecedencia_min_h = 24;

-- Empresas novas (cadastro) já nascem com 24 h
create or replace function criar_minha_empresa(
  p_nome_empresa text,
  p_cnpj         text,
  p_nome         text,
  p_unidade      text,
  p_slug         text
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_email   text;
  v_cnpj    text := nullif(regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'), '');
  v_slug    text := lower(trim(coalesce(p_slug, '')));
  v_empresa uuid;
  v_unidade uuid;
  v_doca    uuid;
begin
  if v_uid is null then
    raise exception 'Entre na sua conta para criar a empresa.';
  end if;

  -- Um pedido por conta de cada vez (evita criar duas empresas com dois cliques)
  perform pg_advisory_xact_lock(hashtextextended('agendadoca:criar_empresa:' || v_uid::text, 0));

  if exists (select 1 from usuarios where id = v_uid and not ativo) then
    raise exception 'Seu acesso foi desativado. Fale com o administrador da sua empresa.';
  end if;
  select empresa_id into v_empresa from usuarios where id = v_uid;
  if found then
    return v_empresa;   -- já criada (ex.: clicou duas vezes)
  end if;
  if exists (select 1 from usuarios_fornecedor where id = v_uid) then
    raise exception 'Este e-mail já é usado por um fornecedor. Use outro e-mail para o armazém.';
  end if;

  select email into v_email from auth.users where id = v_uid;
  if length(trim(coalesce(p_nome_empresa, ''))) < 2 then
    raise exception 'Informe o nome da empresa.';
  end if;
  if length(trim(coalesce(p_nome, ''))) < 2 then
    raise exception 'Informe o seu nome.';
  end if;
  if v_cnpj is not null and length(v_cnpj) <> 14 then
    raise exception 'CNPJ precisa ter 14 números.';
  end if;
  if v_cnpj is not null and exists (select 1 from empresas where regexp_replace(cnpj, '\D', '', 'g') = v_cnpj) then
    raise exception 'Já existe uma empresa com esse CNPJ. Peça um convite para o administrador dela.';
  end if;
  if v_slug !~ '^[a-z0-9-]{3,60}$' then
    raise exception 'O endereço do link usa só letras minúsculas, números e hífen (3 a 60 caracteres).';
  end if;
  if exists (select 1 from unidades where slug_publico = v_slug) then
    raise exception 'Esse endereço de link já está em uso. Escolha outro.';
  end if;

  insert into empresas (nome, cnpj, plano)
  values (left(trim(p_nome_empresa), 120), v_cnpj, 'free')
  returning id into v_empresa;

  insert into unidades (empresa_id, nome, slug_publico, antecedencia_min_h, capacidade_descarga, capacidade_carga)
  values (v_empresa, left(coalesce(nullif(trim(p_unidade), ''), trim(p_nome_empresa)), 120), v_slug, 24, 1, 1)
  returning id into v_unidade;

  insert into usuarios (id, empresa_id, nome, email, papel)
  values (v_uid, v_empresa, left(trim(p_nome), 120), lower(v_email), 'admin');

  -- Configuração inicial (o admin ajusta em Configurações)
  insert into docas (empresa_id, unidade_id, nome, operacao) values
    (v_empresa, v_unidade, 'Doca 1', 'recebimento'),
    (v_empresa, v_unidade, 'Doca 2', 'expedicao');

  insert into janelas_unidade (empresa_id, unidade_id, dia_semana, hora_inicio, hora_fim, intervalo_slot_min)
  select v_empresa, v_unidade, dia, '07:00', '17:00', 30 from generate_series(1, 5) as dia;

  insert into tipos_carga (empresa_id, unidade_id, nome, duracao_min, minutos_por_palete) values
    (v_empresa, v_unidade, 'Paletizada', 20, 2),
    (v_empresa, v_unidade, 'Carga batida', 90, 0);

  return v_empresa;
end $$;

commit;
