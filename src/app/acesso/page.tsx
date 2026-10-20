import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { sair } from "@/app/painel/actions";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Acesso · AgendaDoca" };

/**
 * Para quem entrou mas não tem acesso ao painel: conclui cadastro/convite pendente,
 * leva fornecedor ao portal e explica os demais casos. Fica fora de /painel para
 * nunca entrar em loop com as telas do painel.
 */
export default async function Acesso() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: perfil } = await supabase.from("usuarios").select("id").eq("id", user.id).maybeSingle();
  if (perfil) redirect("/painel");

  const { data: situacao } = await supabase.rpc("minha_situacao");

  if (situacao === "fornecedor") {
    // Conta de fornecedor entrou pelo painel: leva para o portal dele.
    const { data: portal } = await supabase.rpc("meu_portal");
    if (portal) redirect(`/agendar/${portal as string}`);
  }

  if (situacao === "desativado") {
    return (
      <TelaSemAcesso titulo="Seu acesso foi desativado" email={user.email}>
        Fale com o administrador da sua empresa para reativar.
      </TelaSemAcesso>
    );
  }

  if (situacao === "sem_empresa") {
    // Volta do link de confirmação de e-mail: conclui o que a pessoa começou.
    const meta = user.user_metadata ?? {};
    const convite = meta.convite as { token?: string; nome?: string } | undefined;
    if (convite?.token) {
      const { error } = await supabase.rpc("aceitar_convite", { p_token: convite.token, p_nome: convite.nome ?? "" });
      if (!error) redirect("/acesso");
      // Só volta ao convite quando a pessoa pode resolver lá (expirado ou e-mail diferente)
      if (/expirou|Entre com esse e-mail/.test(error.message)) redirect(`/convite/${encodeURIComponent(convite.token)}`);
    }
    const cadastro = meta.cadastro_armazem as Record<string, string> | undefined;
    if (cadastro?.slug) {
      const { error } = await supabase.rpc("criar_minha_empresa", {
        p_nome_empresa: cadastro.nome_empresa,
        p_cnpj: cadastro.cnpj || null,
        p_nome: cadastro.nome,
        p_unidade: cadastro.unidade,
        p_slug: cadastro.slug,
      });
      if (!error) redirect("/painel/configuracoes?ok=" + encodeURIComponent("Empresa criada! Confira o horário, as docas e os tipos de carga."));
    }
  }

  return (
    <TelaSemAcesso titulo="Sua conta ainda não tem uma empresa" email={user.email}>
      Se você recebeu um convite, abra o link que o administrador mandou. Se é o responsável pelo armazém, crie a
      conta da empresa.
      <Link href="/cadastro" className="btn-marca mt-4 self-start">
        Criar conta do armazém
      </Link>
    </TelaSemAcesso>
  );
}

function TelaSemAcesso({ titulo, email, children }: { titulo: string; email?: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-3 px-4">
      <div className="flex items-center gap-3">
        <Logo />
        <span className="text-lg font-bold">AgendaDoca</span>
      </div>
      <h1 className="text-2xl font-bold">{titulo}</h1>
      <div className="flex flex-col text-[#3E4C55]">{children}</div>
      <form action={sair} className="mt-2 flex flex-wrap items-center gap-3 text-sm text-apagado">
        {email && <span>Logado como {email}</span>}
        <button className="btn-claro">Sair</button>
      </form>
    </main>
  );
}
