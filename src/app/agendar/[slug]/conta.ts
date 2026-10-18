import { redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { UnidadePublica } from "@/lib/tipos";

export type TipoConta = "anonimo" | "equipe" | "sem_cadastro" | "fornecedor" | "outro_armazem";

export type Conta = {
  tipo: TipoConta;
  fornecedor_id: string | null;
  fornecedor_nome: string | null;
  empresa_id: string | null;
  slug_proprio: string | null;
};


/** Dados públicos da unidade do link (nome e tipos de carga). Uma consulta por requisição. */
export const obterUnidade = cache(async (slug: string): Promise<UnidadePublica | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("unidade_publica", { p_slug: slug });
  if (error) throw new Error(error.message);
  return (data as UnidadePublica | null) ?? null;
});

/** Quem está usando o link agora: anônimo, equipe do armazém, fornecedor... */
export const obterConta = cache(async (slug: string) => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data } = await supabase.rpc("minha_conta_no_link", { p_slug: slug });
  const conta: Conta = ((data as Conta[] | null)?.[0] as Conta | undefined) ?? {
    tipo: "anonimo",
    fornecedor_id: null,
    fornecedor_nome: null,
    empresa_id: null,
    slug_proprio: null,
  };
  return { supabase, user, conta };
});

/** Garante que quem está na página é um fornecedor deste link; os demais vão para a tela de entrada. */
export async function garantirFornecedor(slug: string): Promise<Conta & { fornecedor_id: string; empresa_id: string }> {
  const { conta } = await obterConta(slug);
  if (conta.tipo !== "fornecedor" || !conta.fornecedor_id || !conta.empresa_id) {
    redirect(`/agendar/${slug}/entrar`);
  }
  return conta as Conta & { fornecedor_id: string; empresa_id: string };
}
