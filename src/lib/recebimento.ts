import type { Papel } from "@/lib/papel";

export type DocsStatus = "pendente" | "ok" | "pendencia" | "dispensada";

export const DOCS_INFO: Record<DocsStatus, { rotulo: string; classe: string }> = {
  pendente: { rotulo: "Documentos a conferir", classe: "bg-amber-100 text-amber-900" },
  ok: { rotulo: "Documentos OK", classe: "bg-green-100 text-green-900" },
  pendencia: { rotulo: "Pendência de documentos", classe: "bg-red-100 text-red-900" },
  dispensada: { rotulo: "Conferência dispensada", classe: "bg-gray-200 text-gray-700" },
};

/** Documentos liberados para chamar o caminhão à doca. */
export function docsLiberados(s: DocsStatus | null | undefined): boolean {
  return s === "ok" || s === "dispensada";
}

export type EtapaId =
  | "inicio_descarga"
  | "fim_descarga"
  | "inicio_conferencia"
  | "fim_conferencia"
  | "lancamento"
  | "enderecamento"
  | "identificacao"
  | "armazenamento";

export type GrupoEtapa = "Recebimento" | "Lançamento em sistema" | "Identificação" | "Armazenamento";

/** Mesmas regras do banco (etapa_papeis e etapa_depende). */
export const ETAPAS: { id: EtapaId; rotulo: string; grupo: GrupoEtapa; papeis: Papel[]; depende: EtapaId | null }[] = [
  { id: "inicio_descarga", rotulo: "Início da descarga", grupo: "Recebimento", papeis: ["admin", "operador"], depende: null },
  { id: "fim_descarga", rotulo: "Fim da descarga", grupo: "Recebimento", papeis: ["admin", "operador"], depende: "inicio_descarga" },
  { id: "inicio_conferencia", rotulo: "Início da conferência", grupo: "Recebimento", papeis: ["admin", "operador"], depende: null },
  { id: "fim_conferencia", rotulo: "Fim da conferência", grupo: "Recebimento", papeis: ["admin", "operador"], depende: "inicio_conferencia" },
  { id: "lancamento", rotulo: "Lançamento em sistema", grupo: "Lançamento em sistema", papeis: ["admin", "assistente"], depende: "fim_conferencia" },
  { id: "enderecamento", rotulo: "Endereçamento", grupo: "Lançamento em sistema", papeis: ["admin", "assistente"], depende: "lancamento" },
  { id: "identificacao", rotulo: "Identificação dos pallets", grupo: "Identificação", papeis: ["admin", "operador", "assistente"], depende: "lancamento" },
  { id: "armazenamento", rotulo: "Armazenamento", grupo: "Armazenamento", papeis: ["admin", "operador", "assistente"], depende: "identificacao" },
];

export const ETAPA_POR_ID = Object.fromEntries(ETAPAS.map((e) => [e.id, e])) as Record<EtapaId, (typeof ETAPAS)[number]>;

export function ehEtapa(v: string): v is EtapaId {
  return v in ETAPA_POR_ID;
}

export type EtapaFeita = { etapa: EtapaId; em: string; responsavel: string; por?: string | null };

/** Etapas que já podem ser carimbadas (a anterior já foi feita e esta ainda não). */
export function etapasDisponiveis(feitas: Map<EtapaId, EtapaFeita> | Set<EtapaId>): EtapaId[] {
  const tem = (id: EtapaId) => feitas.has(id);
  return ETAPAS.filter((e) => !tem(e.id) && (!e.depende || tem(e.depende))).map((e) => e.id);
}

/** Texto de quem faz a etapa: "Operador", "Assistente (lançamento no ERP)". */
export function quemFaz(e: (typeof ETAPAS)[number]): string {
  const nomes: Partial<Record<Papel, string>> = { operador: "operador", assistente: "assistente (lançamento no ERP)" };
  const lista = e.papeis.filter((p) => p !== "admin").map((p) => nomes[p] ?? p);
  return lista.join(" ou ");
}

export function minutosEntre(a: string | null | undefined, b: string | null | undefined): number | null {
  if (!a || !b) return null;
  const m = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
  return m >= 0 ? m : null;
}

export type ItemConferencia = { item: string; ok: boolean };

export const ITENS_PADRAO_CONFERENCIA = [
  "COA (certificado de análise)",
  "Pedido do XML igual ao pedido do ERP",
  "Flags obrigatórios do pedido",
  "Impostos",
];
