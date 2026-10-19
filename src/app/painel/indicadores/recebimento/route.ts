import { NextResponse, type NextRequest } from "next/server";
import { diaValido, hojeISO, somarDias } from "@/lib/datas";
import { INTERVALOS, lerRecebimentos } from "@/lib/kpis-recebimento";
import { meuPapel } from "@/lib/papel";
import { ETAPAS } from "@/lib/recebimento";
import { createClient } from "@/lib/supabase/server";

const formato = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const f = (iso: string | null | undefined) => (iso ? formato.format(new Date(iso)) : "");

function celula(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  const seguro = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${seguro.replace(/"/g, '""')}"`;
}

const DOCS: Record<string, string> = { pendente: "A conferir", ok: "OK", pendencia: "Pendência", dispensada: "Dispensada" };

/** Planilha (CSV ;) do recebimento: um registro por descarga com todos os horários e responsáveis. Substitui a planilha de KPI. */
export async function GET(req: NextRequest) {
  const papel = await meuPapel();
  if (papel !== "admin" && papel !== "planejador" && papel !== "operador" && papel !== "fiscal")
    return new NextResponse("Sem permissão.", { status: 403 });
  const p = req.nextUrl.searchParams;
  let ate = diaValido(p.get("ate") ?? undefined) ? (p.get("ate") as string) : hojeISO();
  let de = diaValido(p.get("de") ?? undefined) ? (p.get("de") as string) : somarDias(ate, -29);
  if (ate < de) [de, ate] = [ate, de];
  if (de < somarDias(ate, -366)) de = somarDias(ate, -366);

  const supabase = await createClient();
  const linhas = await lerRecebimentos(supabase, de, ate);

  const cab = [
    "Código", "Fornecedor", "Transportadora", "Placa", "Paletes", "Doca", "Situação", "Chegada", "Documentos", "Documentos conferidos em",
    "Encostou na doca",
    ...ETAPAS.flatMap((e) => [e.rotulo, `${e.rotulo} (responsável)`]),
    "Liberação da doca", "Saída",
    ...INTERVALOS.map((i) => `${i.rotulo} (min)`),
  ];
  const csv = [
    cab.map(celula).join(";"),
    ...linhas.map((l) =>
      [
        l.codigo, l.fornecedor, l.transportadora, l.placa, l.paletes, l.doca, l.status, f(l.chegou_em),
        DOCS[l.docs_status ?? "pendente"] ?? "", f(l.docs_em), f(l.em_doca_em),
        ...ETAPAS.flatMap((e) => [f(l.etapas[e.id]?.em), l.etapas[e.id]?.responsavel ?? ""]),
        f(l.liberado_em), f(l.saiu_em),
        ...INTERVALOS.map((i) => i.calc(l) ?? ""),
      ].map(celula).join(";"),
    ),
  ];
  return new NextResponse("﻿" + csv.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="recebimento-${de}_a_${ate}.csv"`,
    },
  });
}
