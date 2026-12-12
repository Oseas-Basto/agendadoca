import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "./env";

/**
 * Cliente com a service role (ignora o RLS). SOMENTE SERVIDOR: usa
 * SUPABASE_SERVICE_ROLE_KEY, que nunca pode ir para o navegador.
 *
 * Quem chama é responsável por conferir a autorização antes (papel do
 * usuário logado, token do link, código válido) e por filtrar sempre
 * pela empresa/fornecedor certos — este cliente enxerga o banco inteiro.
 * Mesmo padrão de `src/app/api/rotina/route.ts`.
 *
 * Devolve null se a chave não estiver configurada, para a tela avisar
 * em vez de quebrar.
 */
export function createAdminClient(): SupabaseClient | null {
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!chave) return null;
  return createClient(SUPABASE_URL, chave, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
