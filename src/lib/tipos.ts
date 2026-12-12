export type Status =
  | "solicitado"
  | "confirmado"
  | "recusado"
  | "cancelado"
  | "chegou"
  | "em_doca"
  | "liberado"
  | "concluido"
  | "no_show";

export type Operacao = "descarga" | "carga";

export type TipoCarga = { id: string; nome: string; duracao_min: number; minutos_por_palete: number };

export type UnidadePublica = {
  nome: string;
  antecedencia_min_h: number;
  /** Aviso mostrado junto do código (null = desativado pelo admin) */
  aviso_chegada?: string | null;
  /** Aviso de privacidade (LGPD) mostrado no link e na portaria */
  aviso_privacidade?: string | null;
  /** Pedido do link entra confirmado quando o horário está livre */
  aprovacao_automatica?: boolean;
  tem_horario: boolean;
  aceita_descarga: boolean;
  aceita_carga: boolean;
  tipos: TipoCarga[];
};

/** Horário livre no link: vagas = quantos caminhões ainda cabem nesse horário. */
export type Horario = { inicio: string; fim: string; vagas: number };

export type Doca = { id: string; nome: string; operacao: "recebimento" | "expedicao" | "ambas"; ativa: boolean };

/** A doca atende a operação do agendamento? (igual a doca_atende no banco) */
export function docaAtende(doca: Pick<Doca, "operacao">, operacao: Operacao): boolean {
  return doca.operacao === "ambas" || (operacao === "descarga" ? doca.operacao === "recebimento" : doca.operacao === "expedicao");
}

/** Duração em minutos: base + min/palete × paletes, para cima em múltiplos de 5 (5 a 720). Igual ao banco. */
export function duracaoEstimada(base: number, porPalete: number, paletes: number | null | undefined): number {
  const bruto = Math.round((base + Number(porPalete || 0) * Math.max(paletes ?? 0, 0)) * 10) / 10;
  return Math.min(720, Math.max(5, Math.ceil(bruto / 5) * 5));
}

/** 90 → "1h30", 45 → "45 min", 120 → "2h". */
export function duracaoTexto(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

export type NotaFiscal = {
  id: string;
  numero: string | null;
  serie: string | null;
  chave: string | null;
  emitente_nome: string | null;
  emitente_cnpj: string | null;
  destinatario_nome: string | null;
  destinatario_doc: string | null;
  data_emissao: string | null;
  valor_total: number | null;
  peso_bruto_kg: number | null;
  volumes: number | null;
  especie: string | null;
  pedidos: string[] | null;
  itens: {
    codigo: string;
    descricao: string;
    ncm: string | null;
    quantidade: number | null;
    unidade: string | null;
    valor: number | null;
    pedido?: string | null;
    item_pedido?: string | null;
  }[];
  arquivo_tipo: "xml" | "pdf" | null;
  arquivo_nome: string | null;
  /** Divergências apontadas pelo banco (emitente, destinatário, nota repetida) */
  alertas?: string[] | null;
};

export const SELECT_NOTAS =
  "notas_fiscais(id, numero, serie, chave, emitente_nome, emitente_cnpj, destinatario_nome, destinatario_doc, " +
  "data_emissao, valor_total, peso_bruto_kg, volumes, especie, pedidos, itens, arquivo_tipo, arquivo_nome, alertas)";

export type Agendamento = {
  id: string;
  codigo: string;
  status: Status;
  inicio: string;
  fim: string;
  operacao: Operacao;
  fornecedor: string | null;
  nota_fiscal: string | null;
  qtd_paletes: number | null;
  placa: string | null;
  motorista_nome: string | null;
  motorista_whatsapp: string | null;
  /** Caminho da foto do motorista (só algumas telas pedem esta coluna) */
  foto_motorista?: string | null;
  observacao: string | null;
  criado_em: string;
  criado_por?: string | null;
  origem?: "link" | "painel";
  doca_id: string | null;
  /** Transportadora digitada pela portaria quando o fornecedor não cadastrou */
  transportadora_nome?: string | null;
  /** Chegou sem o agendamento aprovado: o operador precisa liberar */
  precisa_liberacao?: boolean;
  /** Carga prioritária (marcada pelo admin ou pelo planejador) */
  prioritaria?: boolean;
  /** Conferência de documentos da descarga (pendente, ok, pendencia, dispensada) */
  docs_status?: "pendente" | "ok" | "pendencia" | "dispensada";
  docs_em?: string | null;
  chegou_em?: string | null;
  em_doca_em?: string | null;
  liberado_em?: string | null;
  saiu_em?: string | null;
  docas: { nome: string } | null;
  transportadoras: { nome: string; faltas: number } | null;
  tipos_carga: { nome: string } | null;
  notas_fiscais: NotaFiscal[];
};

/** Colunas pedidas ao banco para montar um Agendamento. */
export const SELECT_AGENDAMENTO =
  "id, codigo, status, inicio, fim, operacao, fornecedor, nota_fiscal, qtd_paletes, placa, " +
  "motorista_nome, motorista_whatsapp, observacao, criado_em, doca_id, transportadora_nome, precisa_liberacao, prioritaria, docs_status, docs_em, chegou_em, em_doca_em, liberado_em, saiu_em, criado_por, origem, " +
  "docas(nome), transportadoras!agendamentos_transportadora_id_fkey(nome, faltas), tipos_carga(nome), " +
  SELECT_NOTAS;

export const STATUS_INFO: Record<Status, { rotulo: string; classe: string }> = {
  solicitado: { rotulo: "Solicitado", classe: "bg-amber-100 text-amber-900" },
  confirmado: { rotulo: "Confirmado", classe: "bg-blue-100 text-blue-900" },
  recusado: { rotulo: "Recusado", classe: "bg-gray-200 text-gray-700" },
  cancelado: { rotulo: "Cancelado", classe: "bg-gray-200 text-gray-700" },
  chegou: { rotulo: "No pátio", classe: "bg-purple-100 text-purple-900" },
  em_doca: { rotulo: "Na doca", classe: "bg-aco text-white" },
  liberado: { rotulo: "Doca liberada · aguardando saída", classe: "bg-teal-100 text-teal-900" },
  concluido: { rotulo: "Concluído", classe: "bg-green-100 text-green-900" },
  no_show: { rotulo: "Não compareceu", classe: "bg-gray-200 text-gray-700" },
};

/**
 * Próximo passo do ciclo (o banco valida as mesmas regras).
 * "chegou" -> "em_doca" não está aqui: é feito pelo ChamarDoca, que pede a doca.
 */
export const PROXIMO_PASSO: Partial<Record<Status, { status: Status; rotulo: string }>> = {
  em_doca: { status: "liberado", rotulo: "Finalizar e liberar doca" },
};

/** Nome da transportadora: a cadastrada pelo fornecedor ou a informada pela portaria. */
export function nomeTransportadora(a: Pick<Agendamento, "transportadoras" | "transportadora_nome">): string | null {
  return a.transportadoras?.nome ?? a.transportadora_nome ?? null;
}
