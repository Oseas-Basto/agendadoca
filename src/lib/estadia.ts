import type { createClient } from "@/lib/supabase/server";

export type VeiculoEstadia = {
  id: string;
  tipo: "agendamento" | "entrada";
  placa: string | null;
  quem: string;
  chegou_em: string;
};

/**
 * Veículos que passaram do limite de espera (desde a chegada) e ainda não saíram.
 * Pode gerar custo de estadia (Lei 11.442: 5 h para carga e descarga).
 */
export async function veiculosEmEstadia(
  supabase: Awaited<ReturnType<typeof createClient>>,
  verEntradas: boolean,
): Promise<{ limiteMin: number; lista: VeiculoEstadia[] }> {
  const { data: unidade } = await supabase
    .from("unidades")
    .select("id, limite_espera_min")
    .order("criado_em")
    .limit(1)
    .maybeSingle();
  if (!unidade) return { limiteMin: 300, lista: [] };
  const limiteMin = (unidade.limite_espera_min as number) ?? 300;
  const corte = new Date(Date.now() - limiteMin * 60000).toISOString();

  const [{ data: ags }, { data: ents }] = await Promise.all([
    supabase
      .from("agendamentos")
      .select("id, placa, fornecedor, transportadora_nome, chegou_em, transportadoras!agendamentos_transportadora_id_fkey(nome)")
      .eq("unidade_id", unidade.id)
      .in("status", ["chegou", "em_doca", "liberado"])
      .lt("chegou_em", corte)
      .order("chegou_em")
      .limit(50),
    verEntradas
      ? supabase
          .from("entradas")
          .select("id, placa, pessoa_nome, empresa_origem, entrada_em")
          .eq("unidade_id", unidade.id)
          .is("saida_em", null)
          .not("placa", "is", null)
          .lt("entrada_em", corte)
          .order("entrada_em")
          .limit(50)
      : Promise.resolve({ data: [] as never[] }),
  ]);

  const lista: VeiculoEstadia[] = [
    ...((ags ?? []) as unknown as {
      id: string;
      placa: string | null;
      fornecedor: string | null;
      transportadora_nome: string | null;
      chegou_em: string;
      transportadoras: { nome: string } | null;
    }[]).map((a) => ({
      id: a.id,
      tipo: "agendamento" as const,
      placa: a.placa,
      quem: a.transportadoras?.nome ?? a.transportadora_nome ?? a.fornecedor ?? "—",
      chegou_em: a.chegou_em,
    })),
    ...((ents ?? []) as { id: string; placa: string | null; pessoa_nome: string; empresa_origem: string | null; entrada_em: string }[]).map(
      (e) => ({
        id: e.id,
        tipo: "entrada" as const,
        placa: e.placa,
        quem: e.empresa_origem ?? e.pessoa_nome,
        chegou_em: e.entrada_em,
      }),
    ),
  ].sort((a, b) => a.chegou_em.localeCompare(b.chegou_em));

  return { limiteMin, lista };
}
