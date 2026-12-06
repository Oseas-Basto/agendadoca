import { limitesDoDia } from "@/lib/datas";
import { ETAPAS, minutosEntre, type EtapaId } from "@/lib/recebimento";
import type { createClient } from "@/lib/supabase/server";

export type LinhaRecebimento = {
  id: string;
  codigo: string;
  status: string;
  fornecedor: string | null;
  transportadora: string | null;
  placa: string | null;
  paletes: number | null;
  doca: string | null;
  chegou_em: string | null;
  docs_status: string | null;
  docs_em: string | null;
  em_doca_em: string | null;
  liberado_em: string | null;
  saiu_em: string | null;
  etapas: Partial<Record<EtapaId, { em: string; responsavel: string }>>;
};

/** Cada intervalo medido no recebimento (em minutos). */
export const INTERVALOS: { id: string; rotulo: string; dica: string; calc: (l: LinhaRecebimento) => number | null }[] = [
  { id: "espera", rotulo: "Espera no pátio", dica: "chegada → encostou na doca", calc: (l) => minutosEntre(l.chegou_em, l.em_doca_em) },
  { id: "docs", rotulo: "Conferência de documentos", dica: "chegada → documentos OK", calc: (l) => minutosEntre(l.chegou_em, l.docs_em) },
  { id: "descarga", rotulo: "Descarga", dica: "início → fim da descarga", calc: (l) => minutosEntre(l.etapas.inicio_descarga?.em, l.etapas.fim_descarga?.em) },
  { id: "conferencia", rotulo: "Conferência física", dica: "início → fim da conferência", calc: (l) => minutosEntre(l.etapas.inicio_conferencia?.em, l.etapas.fim_conferencia?.em) },
  { id: "doca", rotulo: "Tempo na doca", dica: "encostou → liberou a doca", calc: (l) => minutosEntre(l.em_doca_em, l.liberado_em ?? l.saiu_em) },
  { id: "lancamento", rotulo: "Até o lançamento", dica: "fim da conferência → lançamento", calc: (l) => minutosEntre(l.etapas.fim_conferencia?.em, l.etapas.lancamento?.em) },
  { id: "enderecamento", rotulo: "Lançamento → endereçamento", dica: "lançamento → endereçamento", calc: (l) => minutosEntre(l.etapas.lancamento?.em, l.etapas.enderecamento?.em) },
  { id: "armazenamento", rotulo: "Identificação → armazenamento", dica: "identificação → armazenamento", calc: (l) => minutosEntre(l.etapas.identificacao?.em, l.etapas.armazenamento?.em) },
  { id: "ciclo", rotulo: "Ciclo total", dica: "chegada → armazenamento", calc: (l) => minutosEntre(l.chegou_em, l.etapas.armazenamento?.em) },
];

export type Estatistica = { n: number; media: number | null; mediana: number | null; p90: number | null };

export function estatistica(valores: (number | null)[]): Estatistica {
  const v = valores.filter((x): x is number => x != null).sort((a, b) => a - b);
  if (!v.length) return { n: 0, media: null, mediana: null, p90: null };
  const pos = (p: number) => v[Math.min(v.length - 1, Math.ceil(p * v.length) - 1)];
  return { n: v.length, media: Math.round(v.reduce((a, b) => a + b, 0) / v.length), mediana: pos(0.5), p90: pos(0.9) };
}

/** Descargas com chegada no período e os carimbos do protocolo (a RLS limita ao que o usuário pode ver). */
export async function lerRecebimentos(
  supabase: Awaited<ReturnType<typeof createClient>>,
  de: string,
  ate: string,
): Promise<LinhaRecebimento[]> {
  const { data } = await supabase
    .from("agendamentos")
    .select(
      "id, codigo, status, fornecedor, transportadora_nome, placa, qtd_paletes, chegou_em, docs_status, docs_em, em_doca_em, liberado_em, saiu_em, transportadoras!agendamentos_transportadora_id_fkey(nome), docas(nome)",
    )
    .eq("operacao", "descarga")
    .not("chegou_em", "is", null)
    .gte("chegou_em", new Date(limitesDoDia(de).de).toISOString())
    .lt("chegou_em", new Date(limitesDoDia(ate).ate).toISOString())
    .order("chegou_em")
    .limit(5000);
  const ags = (data ?? []) as unknown as (Record<string, unknown> & {
    id: string;
    transportadoras: { nome: string } | null;
    docas: { nome: string } | null;
  })[];

  const porAg = new Map<string, LinhaRecebimento["etapas"]>();
  // Em lotes: a lista de ids vai na URL da consulta
  for (let i = 0; i < ags.length; i += 150) {
    const ids = ags.slice(i, i + 150).map((a) => a.id);
    const { data: et } = await supabase.from("etapas_recebimento").select("agendamento_id, etapa, em, responsavel").in("agendamento_id", ids);
    for (const e of (et ?? []) as { agendamento_id: string; etapa: EtapaId; em: string; responsavel: string }[]) {
      const m = porAg.get(e.agendamento_id) ?? {};
      m[e.etapa] = { em: e.em, responsavel: e.responsavel };
      porAg.set(e.agendamento_id, m);
    }
  }

  return ags.map((a) => ({
    id: a.id,
    codigo: a.codigo as string,
    status: a.status as string,
    fornecedor: a.fornecedor as string | null,
    transportadora: a.transportadoras?.nome ?? (a.transportadora_nome as string | null),
    placa: a.placa as string | null,
    paletes: a.qtd_paletes as number | null,
    doca: a.docas?.nome ?? null,
    chegou_em: a.chegou_em as string | null,
    docs_status: a.docs_status as string | null,
    docs_em: a.docs_em as string | null,
    em_doca_em: a.em_doca_em as string | null,
    liberado_em: a.liberado_em as string | null,
    saiu_em: a.saiu_em as string | null,
    etapas: porAg.get(a.id) ?? {},
  }));
}

export { ETAPAS };
