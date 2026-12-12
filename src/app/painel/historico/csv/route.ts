import { NextResponse, type NextRequest } from "next/server";
import { diaValido, hojeISO, somarDias } from "@/lib/datas";
import { lerHistorico, TIPOS_REGISTRO } from "@/lib/historico";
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

function celula(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  // Evita fórmulas abertas no Excel e escapa aspas
  const seguro = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${seguro.replace(/"/g, '""')}"`;
}

/** Planilha (CSV, separador ;) do histórico da portaria. */
export async function GET(req: NextRequest) {
  const papel = await meuPapel();
  if (papel !== "admin" && papel !== "portaria") return new NextResponse("Sem permissão.", { status: 403 });
  const p = req.nextUrl.searchParams;
  const hoje = hojeISO();
  let de = diaValido(p.get("de") ?? undefined) ? (p.get("de") as string) : hoje;
  let ate = diaValido(p.get("ate") ?? undefined) ? (p.get("ate") as string) : de;
  if (ate < de) [de, ate] = [ate, de];
  if (ate > somarDias(de, 31)) ate = somarDias(de, 31);
  const filtro = (["todos", "agendados", "avulsos"].includes(p.get("filtro") ?? "") ? p.get("filtro") : "todos") as
    | "todos"
    | "agendados"
    | "avulsos";

  const supabase = await createClient();
  const registros = await lerHistorico(supabase, de, ate, (p.get("q") ?? "").slice(0, 60), filtro);
  const linhas = [
    ["Entrada", "Saída", "Permanência (min)", "Tipo", "Placa", "Pessoa", "Empresa", "Destino", "Código", "Detalhe"].map(celula).join(";"),
    ...registros.map((r) =>
      [
        formato.format(new Date(r.entrada)),
        r.saida ? formato.format(new Date(r.saida)) : "",
        r.saida ? Math.round((new Date(r.saida).getTime() - new Date(r.entrada).getTime()) / 60000) : "",
        TIPOS_REGISTRO[r.tipo] ?? r.tipo,
        r.placa,
        r.pessoa,
        r.empresa,
        r.destino,
        r.codigo,
        r.detalhe ?? "",
      ]
        .map(celula)
        .join(";"),
    ),
  ];
  return new NextResponse("﻿" + linhas.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="historico-portaria-${de}_a_${ate}.csv"`,
    },
  });
}
