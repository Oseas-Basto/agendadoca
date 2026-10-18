// Leitura do XML da NF-e (modelo 55) no navegador.
// O XML segue o leiaute da Receita: nfeProc > NFe > infNFe (ide, emit, dest, det, total, transp).

export type ItemNota = {
  codigo: string;
  descricao: string;
  ncm: string | null;
  quantidade: number | null;
  unidade: string | null;
  valor: number | null;
  pedido: string | null;
  item_pedido: string | null;
};

export type DadosNota = {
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
  peso_liquido_kg: number | null;
  volumes: number | null;
  especie: string | null;
  /** Números de pedido de compra encontrados na nota (cabeçalho, itens ou informações complementares). */
  pedidos: string[];
  itens: ItemNota[];
};

/** Nota pronta para enviar ao banco: dados extraídos (ou só o número) + arquivo. */
export type NotaAnexada = Partial<DadosNota> & {
  numero: string | null;
  arquivo_path: string | null;
  arquivo_tipo: "xml" | "pdf" | null;
  arquivo_nome: string | null;
};

export class ErroNota extends Error {}

// "PEDIDO: 4500123456", "Pedido de compra nº 7788", "PED. 12345", "N/ PEDIDO 99-001" (precisa ter algum dígito)
const PEDIDO_NO_TEXTO =
  /\bPED(?:IDO)?\.?(?:\s+DE\s+COMPRAS?)?\s*(?:N(?:[º°o.]|UMERO)?\.?\s*)?[:\-]?\s*((?=[A-Z0-9\/\-.]*\d)[A-Z0-9][A-Z0-9\/\-.]{2,30})/gi;

function primeiro(raiz: Element | Document, tag: string): Element | null {
  return raiz.getElementsByTagNameNS("*", tag)[0] ?? null;
}

function texto(raiz: Element | Document | null, tag: string): string | null {
  if (!raiz) return null;
  const v = primeiro(raiz, tag)?.textContent?.trim();
  return v ? v : null;
}

function numero(raiz: Element | Document | null, tag: string): number | null {
  const v = texto(raiz, tag);
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Lê o conteúdo de um XML de NF-e. Lança ErroNota com mensagem para o usuário se não for uma NF-e. */
export function lerXmlNFe(conteudo: string): DadosNota {
  const doc = new DOMParser().parseFromString(conteudo, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new ErroNota("O arquivo não é um XML válido.");
  }
  const inf = primeiro(doc, "infNFe");
  if (!inf) {
    throw new ErroNota("Este XML não parece ser de uma NF-e (não encontrei os dados da nota).");
  }

  const ide = primeiro(inf, "ide");
  const emit = primeiro(inf, "emit");
  const dest = primeiro(inf, "dest");
  const icmsTot = primeiro(inf, "ICMSTot");
  const transp = primeiro(inf, "transp");

  // Chave: preferir a do protocolo de autorização; senão, o atributo Id="NFe<44 dígitos>"
  const chaveProt = texto(doc, "chNFe");
  const chaveId = (inf.getAttribute("Id") ?? "").replace(/^NFe/, "");
  const chave = [chaveProt, chaveId].find((c) => c && /^\d{44}$/.test(c)) ?? null;

  // Volumes: pode haver vários <vol>; soma quantidades e pesos
  let volumes: number | null = null;
  let pesoB: number | null = null;
  let pesoL: number | null = null;
  let especie: string | null = null;
  if (transp) {
    for (const vol of Array.from(transp.getElementsByTagNameNS("*", "vol"))) {
      const q = numero(vol, "qVol");
      const pb = numero(vol, "pesoB");
      const pl = numero(vol, "pesoL");
      if (q !== null) volumes = (volumes ?? 0) + q;
      if (pb !== null) pesoB = (pesoB ?? 0) + pb;
      if (pl !== null) pesoL = (pesoL ?? 0) + pl;
      especie = especie ?? texto(vol, "esp");
    }
  }

  const itens: ItemNota[] = Array.from(inf.getElementsByTagNameNS("*", "det")).map((det) => {
    const prod = primeiro(det, "prod");
    return {
      codigo: texto(prod, "cProd") ?? "",
      descricao: texto(prod, "xProd") ?? "",
      ncm: texto(prod, "NCM"),
      quantidade: numero(prod, "qCom"),
      unidade: texto(prod, "uCom"),
      valor: numero(prod, "vProd"),
      pedido: texto(prod, "xPed"),
      item_pedido: texto(prod, "nItemPed"),
    };
  });

  // Pedido de compra: cabeçalho <compra><xPed> e/ou <xPed> de cada item.
  // Se nenhum vier preenchido, procura "PEDIDO ..." nas informações complementares.
  const pedidos = new Set<string>();
  const pedidoCabecalho = texto(primeiro(inf, "compra"), "xPed");
  if (pedidoCabecalho) pedidos.add(pedidoCabecalho);
  for (const it of itens) if (it.pedido) pedidos.add(it.pedido);
  if (pedidos.size === 0) {
    const infCpl = texto(primeiro(inf, "infAdic"), "infCpl") ?? "";
    for (const m of infCpl.matchAll(PEDIDO_NO_TEXTO)) pedidos.add(m[1].replace(/[.,;]+$/, ""));
  }

  return {
    numero: texto(ide, "nNF"),
    serie: texto(ide, "serie"),
    chave,
    emitente_nome: texto(emit, "xNome"),
    emitente_cnpj: texto(emit, "CNPJ") ?? texto(emit, "CPF"),
    destinatario_nome: texto(dest, "xNome"),
    destinatario_doc: texto(dest, "CNPJ") ?? texto(dest, "CPF"),
    data_emissao: texto(ide, "dhEmi") ?? texto(ide, "dEmi"),
    valor_total: numero(icmsTot, "vNF"),
    peso_bruto_kg: pesoB,
    peso_liquido_kg: pesoL,
    volumes,
    especie,
    pedidos: Array.from(pedidos)
      .map((p) => p.trim().slice(0, 60))
      .filter(Boolean)
      .slice(0, 20),
    itens: itens.slice(0, 500),
  };
}

// ---------------------------------------------------------------------
// Formatação para as telas
// ---------------------------------------------------------------------
export function formatarMoeda(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v);
}

export function formatarPeso(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(v)} kg`;
}

export function formatarQtd(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(v);
}

export function formatarDoc(d: string | null | undefined): string {
  if (!d) return "—";
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return d;
}
