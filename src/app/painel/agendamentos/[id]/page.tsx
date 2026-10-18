import Link from "next/link";
import { notFound } from "next/navigation";
import { diaDoISO } from "@/lib/datas";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import type { Operacao, Status } from "@/lib/tipos";
import { dadosDoFormulario } from "../dados";
import { FormAgendamento } from "../FormAgendamento";

type Props = { params: Promise<{ id: string }> };

export const metadata = { title: "Editar agendamento · AgendaDoca" };

export default async function EditarAgendamento({ params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const papel = await exigirPapel(["admin", "planejador"]);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data } = await supabase
    .from("agendamentos")
    .select("id, codigo, status, inicio, operacao, tipo_carga_id, qtd_paletes, observacao, prioritaria, fornecedor, criado_por")
    .eq("id", id)
    .maybeSingle();
  const a = data as {
    id: string;
    codigo: string;
    status: Status;
    inicio: string;
    operacao: Operacao;
    tipo_carga_id: string;
    qtd_paletes: number | null;
    observacao: string | null;
    prioritaria: boolean;
    fornecedor: string | null;
    criado_por: string | null;
  } | null;
  if (!a) notFound();

  const pode = (papel === "admin" || papel === "planejador") && (a.status === "solicitado" || a.status === "confirmado");
  const { tipos } = await dadosDoFormulario(supabase, papel, user?.id ?? "");

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 p-4 sm:p-8">
      <Link href="/painel/agendamentos" className="self-start text-sm text-apagado underline underline-offset-2">
        ← Agendamentos
      </Link>
      <div className="flex flex-col gap-1">
        <span className="font-mono text-sm text-apagado">{a.codigo}</span>
        <h1 className="text-3xl font-bold tracking-tight">Editar agendamento</h1>
      </div>
      {pode ? (
        <FormAgendamento
          fornecedores={[]}
          tipos={tipos}
          atual={{
            id: a.id,
            fornecedor_nome: a.fornecedor ?? "—",
            operacao: a.operacao,
            tipo_carga_id: a.tipo_carga_id,
            qtd_paletes: a.qtd_paletes,
            observacao: a.observacao,
            prioritaria: a.prioritaria ?? false,
            dia: diaDoISO(a.inicio),
            inicio: a.inicio,
          }}
        />
      ) : (
        <p className="cartao p-5 text-apagado">
          {a.status === "solicitado" || a.status === "confirmado"
            ? "Você só edita agendamentos dos fornecedores pelos quais é responsável."
            : "Este agendamento não pode mais ser alterado."}
        </p>
      )}
    </main>
  );
}
