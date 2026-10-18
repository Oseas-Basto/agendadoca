-- =====================================================================
-- LIMPEZA GERAL: apaga todos os cadastros e movimentos, mantendo só o admin
-- ATENÇÃO: não tem como desfazer. Rode no SQL Editor do Supabase.
--
-- 1) Troque o e-mail abaixo pelo e-mail do administrador que vai ficar.
-- 2) Rode o arquivo inteiro.
--
-- FICA:   o login do admin, a empresa dele e a configuração da unidade
--         (link, regras, horários/turnos, docas, tipos de carga, bloqueios, setores).
-- APAGA:  todos os outros logins (planejadores, operadores, portaria, fornecedores),
--         fornecedores, transportadoras, motoristas, convites, agendamentos, notas,
--         histórico, entradas da portaria, ocorrências e as outras empresas de teste.
-- Os códigos voltam a começar em AG-1000 e OC-1001.
-- =====================================================================

do $$
declare
  v_email text := 'SEU_EMAIL_DE_ADMIN_AQUI';   -- <<< troque aqui
  v_admin uuid;
  v_emp   uuid;
  v_n     int;
begin
  select u.id, u.empresa_id into v_admin, v_emp
    from usuarios u
   where lower(u.email) = lower(trim(v_email)) and u.papel = 'admin' and u.ativo;
  if v_admin is null then
    raise exception 'Nenhum administrador ativo com o e-mail "%". Confira o e-mail no começo do arquivo.', v_email;
  end if;

  -- Movimentos da empresa do admin
  delete from ocorrencias  where empresa_id = v_emp;           -- itens e fotos vão junto
  delete from notificacoes where empresa_id = v_emp;
  delete from entradas     where empresa_id = v_emp;
  delete from agendamentos where empresa_id = v_emp;           -- notas e histórico vão junto
  get diagnostics v_n = row_count; raise notice 'Agendamentos apagados: %', v_n;

  -- Cadastros da empresa do admin
  delete from convites        where empresa_id = v_emp;
  delete from motoristas      where empresa_id = v_emp;
  delete from transportadoras where empresa_id = v_emp;
  delete from usuarios_fornecedor where empresa_id = v_emp;
  delete from fornecedores    where empresa_id = v_emp;
  get diagnostics v_n = row_count; raise notice 'Fornecedores apagados: %', v_n;

  -- Outras empresas (testes) com tudo o que é delas
  delete from empresas where id <> v_emp;
  get diagnostics v_n = row_count; raise notice 'Outras empresas apagadas: %', v_n;

  -- Todos os logins, menos o do admin (equipe e fornecedores)
  delete from usuarios where id <> v_admin;
  delete from usuarios_fornecedor where id <> v_admin;
  delete from auth.users where id <> v_admin;
  get diagnostics v_n = row_count; raise notice 'Logins apagados: %', v_n;

  -- Fila de arquivos (os arquivos no Storage se apagam pelo painel do Supabase)
  delete from arquivos_apagar;

  -- Códigos voltam ao começo
  perform setval('agendamento_codigo_seq', 1000, false);
  perform setval('ocorrencia_numero_seq', 1001, false);

  raise notice 'Pronto. Ficou só o admin % e a configuração da unidade.', v_email;
end $$;
