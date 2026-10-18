-- 0014: (1) o planejador edita e cancela qualquer agendamento dos fornecedores
-- pelos quais é responsável (inclusive os criados pelo admin ou pelo próprio
-- fornecedor), além dos que ele mesmo criou.
-- (2) Flag de carga prioritária nos agendamentos do admin e do planejador.
begin;

-- Carga prioritária: marcada pelo admin ou pelo planejador ao agendar pelo painel.
-- Operador e portaria não alteram (o trigger de permissão bloqueia mudanças fora do status).
alter table agendamentos add column if not exists prioritaria boolean not null default false;

-- As funções ganham um parâmetro novo: remove as versões antigas para não ficarem duas.
drop function if exists criar_agendamento_interno(uuid, operacao_t, uuid, timestamptz, int, text);
drop function if exists editar_agendamento_interno(uuid, timestamptz, uuid, int, text);

create or replace function planejador_pode(p_ag agendamentos)
returns boolean language sql stable security definer set search_path = public as $$
  -- coalesce: em pedido do link criado_por é nulo, e nulo dentro do IF deixaria passar
  select coalesce(p_ag.criado_por = auth.uid(), false)
      or exists (select 1 from fornecedores f
                  where f.id = p_ag.fornecedor_id
                    and f.empresa_id = p_ag.empresa_id
                    and f.planejador_id = auth.uid());
$$;
revoke execute on function planejador_pode(agendamentos) from public, anon;
grant  execute on function planejador_pode(agendamentos) to authenticated;

create or replace function editar_agendamento_interno(
  p_agendamento   uuid,
  p_inicio        timestamptz,
  p_tipo_carga_id uuid,
  p_qtd_paletes   int,
  p_observacao    text default null,
  p_prioritaria   boolean default null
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
  if not (sou('{admin}') or (sou('{planejador}') and coalesce(planejador_pode(v_ag), false))) then
    raise exception 'Sem permissão: você só edita agendamentos dos seus fornecedores.';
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
         observacao = nullif(left(trim(coalesce(p_observacao, '')), 500), ''),
         prioritaria = coalesce(p_prioritaria, prioritaria)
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
  if not (sou('{admin}') or (sou('{planejador}') and coalesce(planejador_pode(v_ag), false))) then
    raise exception 'Sem permissão: você só cancela agendamentos dos seus fornecedores.';
  end if;
  if v_ag.status::text not in ('solicitado', 'confirmado') then
    raise exception 'Este agendamento não pode mais ser cancelado.';
  end if;
  perform set_config('agendadoca.sistema', '1', true);
  update agendamentos set status = 'cancelado' where id = v_ag.id;
  perform set_config('agendadoca.sistema', '', true);
end $$;

create or replace function criar_agendamento_interno(
  p_fornecedor_id uuid,
  p_operacao      operacao_t,
  p_tipo_carga_id uuid,
  p_inicio        timestamptz,
  p_qtd_paletes   int,
  p_observacao    text default null,
  p_prioritaria   boolean default false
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
    fornecedor, qtd_paletes, observacao, origem, criado_por, prioritaria)
  values (
    v_u.empresa_id, v_u.id, v_f.id, p_tipo_carga_id, p_operacao, p_inicio, 'confirmado',
    v_f.nome, p_qtd_paletes, nullif(left(trim(coalesce(p_observacao, '')), 500), ''), 'painel', auth.uid(), coalesce(p_prioritaria, false))
  returning codigo into v_codigo;
  return v_codigo;
end $$;

revoke execute on function criar_agendamento_interno(uuid, operacao_t, uuid, timestamptz, int, text, boolean) from public, anon;
revoke execute on function editar_agendamento_interno(uuid, timestamptz, uuid, int, text, boolean) from public, anon;
grant  execute on function criar_agendamento_interno(uuid, operacao_t, uuid, timestamptz, int, text, boolean) to authenticated;
grant  execute on function editar_agendamento_interno(uuid, timestamptz, uuid, int, text, boolean) to authenticated;

commit;
