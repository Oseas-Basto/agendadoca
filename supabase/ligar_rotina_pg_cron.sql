-- Liga a rotina automática a cada 10 minutos (não comparecimento, pedidos vencidos, estadia, LGPD).
-- Antes: Supabase > Database > Extensions > ligue "pg_cron". Pode rodar quantas vezes quiser.
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'agendadoca_rotina';
select cron.schedule('agendadoca_rotina', '*/10 * * * *', 'select public.rodar_rotina()');
