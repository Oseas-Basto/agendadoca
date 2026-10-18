import type { createClient } from "@/lib/supabase/server";
import type { TipoCarga } from "@/lib/tipos";

type Cliente = Awaited<ReturnType<typeof createClient>>;

/** Fornecedores ativos que a pessoa pode agendar (o planejador só recebe os dele) e tipos de carga ativos. */
export async function dadosDoFormulario(supabase: Cliente, papel: string, usuarioId: string) {
  let consulta = supabase.from("fornecedores").select("id, nome").eq("ativo", true).order("nome");
  if (papel === "planejador") consulta = consulta.eq("planejador_id", usuarioId);
  const [{ data: forn }, { data: unidade }] = await Promise.all([
    consulta,
    supabase.from("unidades").select("id").order("criado_em").limit(1).maybeSingle(),
  ]);
  const { data: tipos } = await supabase
    .from("tipos_carga")
    .select("id, nome, duracao_min, minutos_por_palete")
    .eq("unidade_id", unidade?.id ?? "")
    .eq("ativo", true)
    .order("duracao_min");
  return {
    fornecedores: (forn ?? []) as { id: string; nome: string }[],
    tipos: (tipos ?? []) as TipoCarga[],
  };
}
