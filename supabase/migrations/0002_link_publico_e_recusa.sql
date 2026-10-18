-- =====================================================================
-- AgendaDoca · 0002
-- 1. Dados públicos da unidade para o link de agendamento (sem login)
-- 2. Motivo da recusa guardado no agendamento
-- =====================================================================

-- Nome da unidade e tipos de carga ativos; null se o slug não existir
create or replace function unidade_publica(p_slug text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'nome', u.nome,
           'antecedencia_min_h', u.antecedencia_min_h,
           'tipos', coalesce((
             select jsonb_agg(jsonb_build_object('id', t.id, 'nome', t.nome, 'duracao_min', t.duracao_min)
                              order by t.duracao_min, t.nome)
               from tipos_carga t
              where t.unidade_id = u.id and t.ativo), '[]'::jsonb))
    from unidades u
   where u.slug_publico = p_slug
$$;

grant execute on function unidade_publica(text) to anon, authenticated;

alter table agendamentos add column if not exists motivo_recusa text;
