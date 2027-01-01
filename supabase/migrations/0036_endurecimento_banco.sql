-- 0036: endurecimento do banco (alertas do Supabase conferidos em 01/01/2027)
--
-- O que muda:
-- 1. search_path fixo nas duas funções que estavam sem ele
--    (horario_encaixe e trg_motorista_portaria_foto).
-- 2. A função de trigger trg_motorista_portaria_foto deixa de ser
--    executável via API por anon/authenticated. Trigger continua
--    disparando normalmente; ninguém precisa chamar essa função.
--
-- O que NÃO muda, de propósito:
-- As 5 funções SECURITY DEFINER executáveis por anon são públicas por
-- desenho e já têm search_path fixo e retorno mínimo:
--   convite_publico     -> exige o token do convite
--   unidade_publica     -> nome/tipos de carga do link público
--   horarios_livres     -> horários livres do link público
--   slug_disponivel     -> só verdadeiro/falso no cadastro
--   minha_conta_no_link -> sem login retorna apenas "anonimo"
-- Revogar o anon quebraria o link do fornecedor, o convite e o cadastro.

alter function public.horario_encaixe(timestamp with time zone, text)
  set search_path = public;

alter function public.trg_motorista_portaria_foto()
  set search_path = public;

revoke execute on function public.trg_motorista_portaria_foto()
  from public, anon, authenticated;

comment on function public.convite_publico(text) is
  'Pública por desenho: exige o token do convite e retorna só empresa, e-mail, papel e situação.';
comment on function public.unidade_publica(text) is
  'Pública por desenho: dados mínimos da unidade do link de agendamento.';
comment on function public.horarios_livres(text, date, uuid, public.operacao_t, integer) is
  'Pública por desenho: horários livres do link de agendamento, sem dados de fornecedores.';
comment on function public.slug_disponivel(text) is
  'Pública por desenho: retorna só verdadeiro/falso para o cadastro de armazém.';
comment on function public.minha_conta_no_link(text) is
  'Pública por desenho: sem login retorna apenas o tipo anonimo.';
