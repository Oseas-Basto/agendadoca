-- Dados de exemplo para desenvolvimento (os mesmos das telas do protótipo)
-- O usuário do painel é criado depois do primeiro login, ligado a esta empresa.

insert into empresas (id, nome, cnpj, plano) values
  ('00000000-0000-0000-0000-000000000001', 'Empresa Demo', '00.000.000/0001-00', 'pro');

insert into unidades (id, empresa_id, nome, slug_publico, antecedencia_min_h, limite_faltas,
                      capacidade_descarga, capacidade_carga) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001',
   'CD Principal', 'cd-principal', 24, null, 1, 1);

insert into docas (id, empresa_id, unidade_id, nome, operacao) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Doca 1', 'recebimento'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Doca 2', 'recebimento'),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Doca 3', 'expedicao'),
  ('00000000-0000-0000-0000-0000000000d4', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Doca 4', 'ambas');

-- Horário da unidade: seg–sex 06–18 · sáb 06–12 (os agendamentos terminam até o fim)
insert into janelas_unidade (empresa_id, unidade_id, dia_semana, hora_inicio, hora_fim, intervalo_slot_min)
select '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', dia,
       '06:00', case when dia = 6 then '12:00'::time else '18:00'::time end, 30
  from generate_series(1, 6) as dia;

-- Tipos de carga: a Paletizada calcula o tempo pela quantidade de paletes
insert into tipos_carga (id, empresa_id, unidade_id, nome, duracao_min, minutos_por_palete) values
  ('00000000-0000-0000-0000-0000000000c5', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Paletizada', 20, 2),
  ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Carga batida', 90, 0);
