import Link from "next/link";
import { notFound } from "next/navigation";
import { diaCurto, diaDoISO, hora } from "@/lib/datas";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { CalendarioCopia } from "./CalendarioCopia";

type Props = { params: Promise<{ id: string }> };

export const metadata = { title: "Copiar agendamento · AgendaDoca" };

export default async function CopiarAgendamento({ params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  await exigirPapel(["admin", "planejador"]);
  const supabase = await createClient();
  const { data } = await supabase
    .from("agendamentos")
    .select("id, codigo, inicio, fim, operacao, fornecedor, qtd_paletes, tipos_carga(nome)")
    .eq("id", id)
    .maybeSingle();
  const a = data as unknown as {
    id: string;
    codigo: string;
    inicio: string;
    fim: string;
    operacao: "descarga" | "carga";
    fornecedor: string | null;
    qtd_paletes: number | null;
    tipos_carga: { nome: string } | null;
  } | null;
  if (!a) notFound();

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 p-4 sm:p-8">
      <Link href="/painel/agendamentos" className="self-start text-sm text-apagado underline underline-offset-2">
        ← Agendamentos
      </Link>
      <div className="flex flex-col gap-1">
        <span className="font-mono text-sm text-apagado">{a.codigo}</span>
        <h1 className="text-3xl font-bold tracking-tight">Copiar para outros dias</h1>
        <p className="text-sm text-[#3E4C55]">
          <b>{a.fornecedor ?? "—"}</b> · {a.operacao === "descarga" ? "Entrega" : "Retirada"}
          {a.tipos_carga?.nome ? ` · ${a.tipos_carga.nome}` : ""}
          {a.qtd_paletes != null ? ` · ${a.qtd_paletes} paletes` : ""} · sempre às <b>{hora(a.inicio)}</b> (original em{" "}
          {diaCurto(diaDoISO(a.inicio))})
        </p>
        <p className="text-sm text-apagado">Cada cópia entra confirmada, com os mesmos dados. Depois dá para editar ou cancelar cada uma.</p>
      </div>
      <CalendarioCopia agendamentoId={a.id} diaOriginal={diaDoISO(a.inicio)} />
    </main>
  );
}
