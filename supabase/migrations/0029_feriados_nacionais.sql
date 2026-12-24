-- 0029: feriados nacionais oficiais já vêm fechados para agendamento.
-- Decisão de 24/12/2026: só os feriados oficiais; Carnaval e Corpus
-- Christi (pontos facultativos) continuam abertos. O fechamento vale para
-- o link do fornecedor, a remarcação e o agendamento interno, porque todos
-- passam por horarios_unidade(). Agendamentos já marcados não são cancelados.

create or replace function feriado_nacional(p_dia date)
returns text
language plpgsql immutable set search_path = public as $$
declare
  v_ano int := extract(year from p_dia)::int;
  -- computus gregoriano (domingo de Páscoa)
  a int := v_ano % 19;
  b int := v_ano / 100;
  c int := v_ano % 100;
  d int := b / 4;
  e int := b % 4;
  f int := (b + 8) / 25;
  g int := (b - f + 1) / 3;
  h int := (19 * a + b - d - g + 15) % 30;
  i int := c / 4;
  k int := c % 4;
  l int := (32 + 2 * e + 2 * i - h - k) % 7;
  m int := (a + 11 * h + 22 * l) / 451;
  v_pascoa date := make_date(v_ano, (h + l - 7 * m + 114) / 31,
                             ((h + l - 7 * m + 114) % 31) + 1);
begin
  return case to_char(p_dia, 'MM-DD')
    when '01-01' then 'Confraternização Universal'
    when '04-21' then 'Tiradentes'
    when '05-01' then 'Dia do Trabalhador'
    when '09-07' then 'Independência do Brasil'
    when '10-12' then 'Nossa Senhora Aparecida'
    when '11-02' then 'Finados'
    when '11-15' then 'Proclamação da República'
    when '11-20' then 'Dia da Consciência Negra'
    when '12-25' then 'Natal'
    else case when p_dia = v_pascoa - 2 then 'Sexta-feira Santa' end
  end;
end $$;
revoke execute on function feriado_nacional(date) from public, anon, authenticated;

-- horarios_unidade igual à da 0015, com o feriado fechando o dia inteiro.
create or replace function horarios_unidade(
  p_unidade uuid, p_dia date, p_tipo_carga_id uuid, p_operacao operacao_t,
  p_qtd_paletes int, p_ignorar uuid, p_min_inicio timestamptz)
returns table (inicio timestamptz, fim timestamptz, vagas int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_u   unidades;
  v_dur int;
begin
  if p_dia is null or p_dia < current_date - 1 or p_dia > current_date + 120 then
    return;
  end if;
  if feriado_nacional(p_dia) is not null then
    return;
  end if;
  select * into v_u from unidades where id = p_unidade;
  select duracao_agendamento(t.id, p_qtd_paletes) into v_dur
    from tipos_carga t where t.id = p_tipo_carga_id and t.unidade_id = p_unidade and t.ativo;
  if v_u.id is null or v_dur is null then
    return;
  end if;
  return query
    with base as (
      -- a janela pode começar no próprio dia ou no dia anterior (turno da noite)
      select d.dia, j.hora_inicio, j.hora_fim, j.intervalo_slot_min
        from (values (p_dia), (p_dia - 1)) as d(dia)
        join janelas_unidade j on j.unidade_id = p_unidade and j.dia_semana = extract(dow from d.dia)
       where d.dia = p_dia or j.hora_fim < j.hora_inicio
    ),
    slots as (
      select distinct (s.ts at time zone v_u.fuso_horario) as ini
        from base b
        cross join lateral generate_series(
          b.dia + b.hora_inicio,
          b.dia + b.hora_fim
            + case when b.hora_fim < b.hora_inicio then interval '1 day' else interval '0' end
            - make_interval(mins => v_dur),
          make_interval(mins => b.intervalo_slot_min)) as s(ts)
       where s.ts::date = p_dia
    )
    select s.ini, s.ini + make_interval(mins => v_dur), v.vagas
      from slots s
      cross join lateral (
        select coalesce(vagas_no_periodo(p_unidade, p_operacao, s.ini, s.ini + make_interval(mins => v_dur), p_ignorar), 0) as vagas) v
     where s.ini >= p_min_inicio and v.vagas > 0
     order by s.ini;
end $$;
revoke execute on function horarios_unidade(uuid, date, uuid, operacao_t, int, uuid, timestamptz) from public, anon, authenticated;
