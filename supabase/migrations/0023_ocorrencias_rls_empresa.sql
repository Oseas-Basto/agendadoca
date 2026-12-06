-- 0023: corrige as policies de leitura de ocorrencia_itens e ocorrencia_fotos.
--
-- Antes, a policy equipe_le de ambas as tabelas só verificava a existência da
-- ocorrência (exists ... where o.id = ...), sem checar empresa nem papel: qualquer
-- usuário autenticado, de qualquer empresa, lia itens e fotos de ocorrências de
-- todas as empresas via PostgREST (achado A1 da auditoria de segurança de 06/12/2026).
--
-- Agora a leitura espelha a policy equipe_le de ocorrencias: admin e operador da
-- própria empresa, e planejador somente das ocorrências dos fornecedores dele e
-- fora de rascunho. Portaria continua sem ver ocorrências. O equipe_altera das
-- duas tabelas já estava correto e não foi tocado.

drop policy if exists equipe_le on ocorrencia_itens;
create policy equipe_le on ocorrencia_itens for select to authenticated
  using (empresa_id = (select minha_empresa())
         and ((select sou('{admin,operador}'))
              or ((select sou('{planejador}'))
                  and exists (select 1 from ocorrencias o
                              where o.id = ocorrencia_itens.ocorrencia_id
                                and o.empresa_id = ocorrencia_itens.empresa_id
                                and o.status <> 'rascunho'
                                and o.fornecedor_id in (select f.id from fornecedores f
                                                        where f.planejador_id = (select auth.uid()))))));

drop policy if exists equipe_le on ocorrencia_fotos;
create policy equipe_le on ocorrencia_fotos for select to authenticated
  using (empresa_id = (select minha_empresa())
         and ((select sou('{admin,operador}'))
              or ((select sou('{planejador}'))
                  and exists (select 1 from ocorrencias o
                              where o.id = ocorrencia_fotos.ocorrencia_id
                                and o.empresa_id = ocorrencia_fotos.empresa_id
                                and o.status <> 'rascunho'
                                and o.fornecedor_id in (select f.id from fornecedores f
                                                        where f.planejador_id = (select auth.uid()))))));
