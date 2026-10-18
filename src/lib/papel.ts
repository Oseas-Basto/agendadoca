import { redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type Papel = "admin" | "planejador" | "operador" | "portaria";

export const NOMES_PAPEL: Record<Papel, string> = {
  admin: "Administrador",
  planejador: "Planejador de materiais",
  operador: "Operador",
  portaria: "Portaria",
};

/** Papel do usuário logado no armazém (null se não for da equipe). Uma consulta por requisição. */
export const meuPapel = cache(async (): Promise<Papel | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.from("usuarios").select("papel, ativo").eq("id", user.id).maybeSingle();
  return data?.ativo ? (data.papel as Papel) : null;
});

/** Aprovar ou recusar pedidos de fornecedor: só o administrador (o banco confere de novo). */
export function podeDecidir(papel: Papel | null): boolean {
  return papel === "admin";
}

/** Chamar o caminhão para a doca e liberar a doca: operador (e admin). */
export function podeChamarDoca(papel: Papel | null): boolean {
  return papel === "admin" || papel === "operador";
}

/** Criar agendamentos pelo painel: admin e planejador. */
export function podeAgendar(papel: Papel | null): boolean {
  return papel === "admin" || papel === "planejador";
}

/** Tela inicial de cada papel. */
export function inicioDoPapel(papel: Papel | null): string {
  if (!papel) return "/acesso"; // sem empresa, desativado ou fornecedor: fora do painel
  if (papel === "portaria") return "/painel/portaria";
  if (papel === "planejador") return "/painel/agendamentos";
  return "/painel/agenda";
}

/** Só deixa ficar na tela quem tem um dos papéis; os outros vão para a tela inicial deles. */
export async function exigirPapel(papeis: Papel[]): Promise<Papel> {
  const papel = await meuPapel();
  if (!papel || !papeis.includes(papel)) redirect(inicioDoPapel(papel));
  return papel;
}

/** Telas da agenda/solicitações: admin e operador. */
export async function barrarPortaria(): Promise<Papel | null> {
  return exigirPapel(["admin", "operador"]);
}
