import { NextResponse, type NextRequest } from "next/server";
import { diaValido, hojeISO, limitesDoDia, somarDias } from "@/lib/datas";
import { meuPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";

const formato = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const f = (iso: string | null) => (iso ? formato.format(new Date(iso)) : "");
const minutos = (a: string | null, b: string | null) =>
  a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000) : "";

function celula(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  const seguro = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${seguro.replace(/"/g, '""')}"`;
}

type Linha = {
  codigo: string;
  status: string;
  operacao: string;
  fornecedor: string | null;
  inicio: string;
  chegou_em: string | null;
  em_doca_em: string | null;
  liberado_em: string | null;
  saiu_em: string | null;
  qtd_paletes: number | null;
  placa: string | null;
  nota_fiscal: string | null;
  prioritaria: boolean;
  origem: string;
  transportadora_nome: string | null;
  transportadoras: { nome: string } | null;
  docas: { nome: string } | null;
  tipos_carga: { nome: string } | null;
};

/** Planilha (CSV ;) dos agendamentos do período com os horários de cada etapa. */
export async function GET(req: NextRequest) {
  const papel = await meuPapel();
  if (papel !== "admin" && papel !== "planejador") return new NextResponse("Sem permissão.", { status: 403 });
  const p = req.nextUrl.searchParams;
  let ate = diaValido(p.get("ate") ?? undefined) ? (p.get("ate") as string) : hojeISO();
  let de = diaValido(p.get("de") ?? undefined) ? (p.get("de") as string) : somarDias(ate, -29);
  if (ate < de) [de, ate] = [ate, de];
  if (de < somarDias(ate, -366)) de = somarDias(ate, -366);

  const supabase = await createClient();
  const { data } = await supabase
    .from("agendamentos")
    .select(
      "codigo, status, operacao, fornecedor, inicio, chegou_em, em_doca_em, liberado_em, saiu_em, qtd_paletes, placa, nota_fiscal, prioritaria, origem, transportadora_nome, transportadoras(nome), docas(nome), tipos_carga(nome)",
    )
    .gte("inicio", new Date(limitesDoDia(de).de).toISOString())
    .lt("inicio", new Date(limitesDoDia(ate).ate).toISOString())
    .order("inicio")
    .limit(20000);
  const linhas = (data ?? []) as unknown as Linha[];
  const csv = [
    [
      "Código", "Situação", "Operação", "Fornecedor", "Transportadora", "Tipo de carga", "Paletes", "Placa", "NF",
      "Prioridade", "Origem", "Agendado", "Chegada", "Doca", "Entrada na doca", "Liberou a doca", "Saída",
      "Espera (min)", "Na doca (min)", "Permanência (min)",
    ].map(celula).join(";"),
    ...linhas.map((a) =>
      [
        a.codigo, a.status, a.operacao === "descarga" ? "Entrega" : "Retirada", a.fornecedor,
        a.transportadoras?.nome ?? a.transportadora_nome, a.tipos_carga?.nome, a.qtd_paletes, a.placa, a.nota_fiscal,
        a.prioritaria ? "Sim" : "", a.origem === "link" ? "Fornecedor" : "Armazém", f(a.inicio), f(a.chegou_em),
        a.docas?.nome, f(a.em_doca_em), f(a.liberado_em), f(a.saiu_em),
        minutos(a.chegou_em, a.em_doca_em), minutos(a.em_doca_em, a.liberado_em ?? a.saiu_em), minutos(a.chegou_em, a.saiu_em),
      ].map(celula).join(";"),
    ),
  ];
  return new NextResponse("﻿" + csv.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="agendamentos-${de}_a_${ate}.csv"`,
    },
  });
}
