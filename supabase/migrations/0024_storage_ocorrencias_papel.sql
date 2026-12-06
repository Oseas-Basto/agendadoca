-- 0024: corrige a policy de leitura das fotos de ocorrência no Storage.
--
-- Antes, a policy "ocorrencias: quem vê a ocorrência vê as fotos"
-- (supabase/migrations/0016_fotos_ocorrencias_lgpd.sql) só verificava a pasta
-- da empresa e a existência da ocorrência: qualquer usuário autenticado da
-- empresa — portaria, ou planejador de ocorrência em rascunho ou de outro
-- fornecedor — baixava a foto direto pelo Storage (achado M2 da auditoria de
-- segurança nº 2, de 06/12/2026).
--
-- Agora a leitura espelha o critério da policy equipe_le de ocorrencias
-- (e de ocorrencia_itens/ocorrencia_fotos, migration 0023): admin e operador
-- da própria empresa, e planejador somente das ocorrências dos fornecedores
-- dele e fora de rascunho. Portaria continua sem ver fotos de ocorrência.
-- A policy de envio "ocorrencias: equipe envia" não foi tocada.
--
-- Rode no SQL Editor do Supabase, em ordem (depois da anterior), uma vez.

drop policy if exists "ocorrencias: quem vê a ocorrência vê as fotos" on storage.objects;
create policy "ocorrencias: quem vê a ocorrência vê as fotos" on storage.objects for select to authenticated
  using (bucket_id = 'ocorrencias'
         and (storage.foldername(name))[1] = (select minha_empresa())::text
         and exists (select 1 from ocorrencias o
                     where o.id::text = (storage.foldername(name))[2]
                       and o.empresa_id = (select minha_empresa())
                       and ((select sou('{admin,operador}'))
                            or ((select sou('{planejador}'))
                                and o.status <> 'rascunho'
                                and o.fornecedor_id in (select f.id from fornecedores f
                                                        where f.planejador_id = (select auth.uid()))))));
