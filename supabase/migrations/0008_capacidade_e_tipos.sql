-- =====================================================================
-- AgendaDoca · 0008 · Capacidade operacional e tipos de carga
--
-- 1. Capacidade: um recebimento e uma expedição por vez.
--    Uma entrega das 06:00 às 07:30 bloqueia outra ENTREGA nesse período,
--    mas uma RETIRADA continua disponível.
--    (O admin pode mudar em Configurações → Horário e capacidade.)
-- 2. Tipos de carga: só "Paletizada" e "Carga batida".
--    A quantidade de paletes já é pedida no link, então a Paletizada calcula o
--    tempo pela quantidade (tempo base + minutos por palete). Os outros tipos são
--    desativados (não apagados: agendamentos antigos continuam com o tipo deles).
--
-- Rode depois do 0007. Pode rodar mais de uma vez.
-- =====================================================================
begin;

-- 1. Capacidade padrão: 1 por operação (unidades novas e as que estavam no automático)
alter table unidades alter column capacidade_descarga set default 1;
alter table unidades alter column capacidade_carga    set default 1;
update unidades set capacidade_descarga = 1 where capacidade_descarga is null;
update unidades set capacidade_carga    = 1 where capacidade_carga    is null;

-- 2. Tipos de carga de cada unidade
-- Paletizada: 20 min + 2 min por palete (28 paletes = 1h20). Ajuste em Configurações.
insert into tipos_carga (empresa_id, unidade_id, nome, duracao_min, minutos_por_palete)
select u.empresa_id, u.id, 'Paletizada', 20, 2
  from unidades u
 where not exists (select 1 from tipos_carga t where t.unidade_id = u.id and t.nome = 'Paletizada');

-- Carga batida: mantém o tempo que já existia; se não existir, 90 min
insert into tipos_carga (empresa_id, unidade_id, nome, duracao_min, minutos_por_palete)
select u.empresa_id, u.id, 'Carga batida', 90, 0
  from unidades u
 where not exists (select 1 from tipos_carga t where t.unidade_id = u.id and t.nome = 'Carga batida');

update tipos_carga set ativo = (nome in ('Paletizada', 'Carga batida'));

commit;
