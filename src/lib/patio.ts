import type { createClient } from "@/lib/supabase/server";
import { docsLiberados } from "@/lib/recebimento";
import { docaAtende, SELECT_AGENDAMENTO, type Agendamento, type Doca, type Operacao } from "@/lib/tipos";

export type SituacaoDoca =
  | { tipo: "livre" }
  | { tipo: "ocupada"; agendamento: Agendamento; desde: string | null }
  | { tipo: "bloqueada"; motivo: string | null };

export type Patio = {
  docas: Doca[];
  situacao: Map<string, SituacaoDoca>;
  /** Caminhões em "chegou": prioritários primeiro, depois do mais antigo para o mais novo. */
  fila: { agendamento: Agendamento; chegada: string | null }[];
  /** Docas que podem receber agora um caminhão dessa operação. */
  livresPara: (operacao: Operacao) => { id: string; nome: string }[];
  /** A unidade exige conferir os documentos antes de chamar uma descarga para a doca. */
  exigeDocs: boolean;
};

/** Descarga que ainda não pode ir para a doca por falta da conferência de documentos. */
export function aguardaDocs(patio: Pick<Patio, "exigeDocs">, a: Pick<Agendamento, "operacao" | "docs_status">): boolean {
  return patio.exigeDocs && a.operacao === "descarga" && !docsLiberados(a.docs_status);
}

type ComEventos = Agendamento & { eventos_agendamento: { tipo: string; ocorrido_em: string }[] | null };

function quando(a: ComEventos, tipo: string): string | null {
  const evs = (a.eventos_agendamento ?? []).filter((e) => e.tipo === tipo).map((e) => e.ocorrido_em);
  return evs.length ? evs.sort().at(-1)! : null;
}

/**
 * Situação atual do pátio: quem está em cada doca, quem espera no pátio e quais docas estão livres.
 * Não filtra por data: um caminhão que chegou ontem e ainda está na doca continua aparecendo.
 */
export async function lerPatio(
  supabase: Awaited<ReturnType<typeof createClient>>,
  unidadeConhecida?: { id: string; conferencia_documental: boolean | null } | null,
): Promise<Patio> {
  const agora = new Date().toISOString();
  // Hoje o painel trabalha com a primeira unidade da empresa (a mesma das Configurações).
  // Quem já buscou a unidade passa aqui e economiza uma ida ao banco em série.
  const unidade =
    unidadeConhecida ??
    (await supabase.from("unidades").select("id, conferencia_documental").order("criado_em").limit(1).maybeSingle()).data;
  const unidadeId = (unidade?.id as string | undefined) ?? "00000000-0000-0000-0000-000000000000";
  const [{ data: docasData }, { data: ativosData }, { data: bloqData }] = await Promise.all([
    supabase.from("docas").select("id, nome, operacao, ativa").eq("unidade_id", unidadeId).eq("ativa", true).order("nome"),
    supabase
      .from("agendamentos")
      .select(`${SELECT_AGENDAMENTO}, eventos_agendamento(tipo, ocorrido_em)`)
      .eq("unidade_id", unidadeId)
      .in("status", ["chegou", "em_doca"])
      .order("inicio")
      .limit(500),
    supabase
      .from("bloqueios")
      .select("doca_id, motivo")
      .eq("unidade_id", unidadeId)
      .lte("inicio", agora)
      .gt("fim", agora),
  ]);

  const docas = (docasData ?? []) as Doca[];
  const ativos = (ativosData ?? []) as unknown as ComEventos[];
  const bloqueios = (bloqData ?? []) as { doca_id: string | null; motivo: string | null }[];
  const unidadeToda = bloqueios.find((b) => b.doca_id === null);

  const situacao = new Map<string, SituacaoDoca>();
  for (const d of docas) {
    const ocupante = ativos.find((a) => a.status === "em_doca" && a.doca_id === d.id);
    const bloq = bloqueios.find((b) => b.doca_id === d.id) ?? unidadeToda;
    if (ocupante) situacao.set(d.id, { tipo: "ocupada", agendamento: ocupante, desde: quando(ocupante, "em_doca") });
    else if (bloq) situacao.set(d.id, { tipo: "bloqueada", motivo: bloq.motivo });
    else situacao.set(d.id, { tipo: "livre" });
  }

  const fila = ativos
    .filter((a) => a.status === "chegou")
    .map((a) => ({ agendamento: a as Agendamento, chegada: quando(a, "chegou") }))
    .sort(
      (x, y) =>
        Number(!!y.agendamento.prioritaria) - Number(!!x.agendamento.prioritaria) ||
        (x.chegada ?? x.agendamento.inicio).localeCompare(y.chegada ?? y.agendamento.inicio),
    );

  const livresPara = (operacao: Operacao) =>
    docas
      .filter((d) => situacao.get(d.id)?.tipo === "livre" && docaAtende(d, operacao))
      .map((d) => ({ id: d.id, nome: d.nome }));

  return { docas, situacao, fila, livresPara, exigeDocs: unidade?.conferencia_documental !== false };
}

/** "há 25 min", "há 1h10". */
export function haTempo(iso: string | null, agora = Date.now()): string {
  if (!iso) return "";
  const min = Math.max(0, Math.round((agora - new Date(iso).getTime()) / 60000));
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `há ${h}h${String(m).padStart(2, "0")}` : `há ${h}h`;
}
