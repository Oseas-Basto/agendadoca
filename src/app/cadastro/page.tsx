import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { createClient } from "@/lib/supabase/server";
import { CadastroArmazem } from "./CadastroArmazem";

export const metadata = { title: "Criar conta do armazém · AgendaDoca" };

export default async function Cadastro() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const { data: perfil } = await supabase.from("usuarios").select("id").eq("id", user.id).maybeSingle();
    if (perfil) redirect("/painel");
    const { data: portal } = await supabase.rpc("meu_portal");
    if (portal) {
      return (
        <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-4">
          <h1 className="text-2xl font-bold">Esta conta é de fornecedor</h1>
          <p className="text-apagado">
            Você entrou com {user.email}, que já é usado para agendar entregas. Para criar a conta de um armazém, saia e use
            outro e-mail.
          </p>
          <Link href={`/agendar/${portal as string}`} className="btn-claro self-start">
            Ir para o portal do fornecedor
          </Link>
        </main>
      );
    }
  }

  return (
    <main className="flex min-h-screen items-start justify-center px-4 py-10 sm:items-center">
      <div className="flex w-full max-w-md flex-col gap-5">
        <Link href="/" className="flex items-center gap-3 self-start">
          <Logo />
          <span className="text-lg font-bold">AgendaDoca</span>
        </Link>
        <CadastroArmazem emailLogado={user?.email ?? null} />
        <p className="text-center text-sm text-apagado">
          Já tem conta?{" "}
          <Link href="/login" className="font-semibold text-marca underline-offset-2 hover:underline">
            Entrar no painel
          </Link>
        </p>
      </div>
    </main>
  );
}
