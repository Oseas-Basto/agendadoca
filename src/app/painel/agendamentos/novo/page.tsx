import Link from "next/link";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { dadosDoFormulario } from "../dados";
import { FormAgendamento } from "../FormAgendamento";

export const metadata = { title: "Novo agendamento · AgendaDoca" };

export default async function NovoAgendamento() {
  const papel = await exigirPapel(["admin", "planejador"]);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { fornecedores, tipos } = await dadosDoFormulario(supabase, papel, user?.id ?? "");

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 p-4 sm:p-8">
      <Link href="/painel/agendamentos" className="self-start text-sm text-apagado underline underline-offset-2">
        ← Agendamentos
      </Link>
      <h1 className="text-3xl font-bold tracking-tight">Novo agendamento</h1>
      {fornecedores.length === 0 ? (
        <p className="cartao p-5 text-apagado">
          {papel === "planejador"
            ? "Nenhum fornecedor está sob sua responsabilidade. Peça ao administrador para vincular os seus fornecedores."
            : "Nenhum fornecedor cadastrado. Cadastre em Fornecedores."}
        </p>
      ) : (
        <FormAgendamento fornecedores={fornecedores} tipos={tipos} />
      )}
    </main>
  );
}
