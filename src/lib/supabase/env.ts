// Aceita a chave nova do Supabase (publishable, "sb_publishable_...") ou a antiga (anon, "eyJ...").
// As variáveis NEXT_PUBLIC_ precisam ser escritas por extenso para o Next.js embuti-las no navegador.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

if (!SUPABASE_URL || !SUPABASE_KEY) {
  throw new Error(
    "Configure o .env.local com NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY " +
      "(ou NEXT_PUBLIC_SUPABASE_ANON_KEY) e reinicie o npm run dev.",
  );
}
