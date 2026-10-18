export const TIPOS_OCORRENCIA: Record<string, string> = {
  falta: "Falta de produto",
  sobra: "Sobra de produto",
  avaria: "Avaria",
  produto_errado: "Produto errado / trocado",
  validade: "Validade / lote",
  embalagem: "Embalagem / paletização",
  documentacao: "Documentação / nota fiscal",
  outro: "Outro",
};

export type SituacaoOcorrencia = "rascunho" | "pendente" | "enviada" | "encerrada" | "cancelada";

export const SITUACAO_OCORRENCIA: Record<SituacaoOcorrencia, { rotulo: string; classe: string }> = {
  rascunho: { rotulo: "Em registro", classe: "bg-gray-200 text-gray-800" },
  pendente: { rotulo: "Com o planejador", classe: "bg-amber-100 text-amber-900" },
  enviada: { rotulo: "Enviada ao fornecedor", classe: "bg-blue-100 text-blue-900" },
  encerrada: { rotulo: "Encerrada", classe: "bg-green-100 text-green-900" },
  cancelada: { rotulo: "Cancelada", classe: "bg-gray-200 text-gray-600" },
};

export type Ocorrencia = {
  id: string;
  codigo: string;
  agendamento_id: string | null;
  fornecedor_id: string | null;
  fornecedor: string | null;
  nota_fiscal: string | null;
  resumo: string | null;
  status: SituacaoOcorrencia;
  criado_em: string;
  concluida_em: string | null;
  enviada_em: string | null;
  encerrada_em: string | null;
  observacao_planejador: string | null;
  criado_por: string | null;
};

export type ItemOcorrencia = {
  id: string;
  tipo: string;
  produto: string;
  quantidade: number | null;
  unidade_medida: string | null;
  descricao: string | null;
};

export type FotoOcorrencia = { id: string; path: string; legenda: string | null };

export const SELECT_OCORRENCIA =
  "id, codigo, agendamento_id, fornecedor_id, fornecedor, nota_fiscal, resumo, status, criado_em, concluida_em, enviada_em, encerrada_em, observacao_planejador, criado_por";

export function formatarQuantidade(q: number | null, un: string | null): string {
  if (q == null) return "—";
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(q)}${un ? ` ${un}` : ""}`;
}
