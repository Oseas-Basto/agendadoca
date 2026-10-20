import Link from "next/link";
import { Logo } from "@/components/Logo";
import { createClient } from "@/lib/supabase/server";
import { AceitarConvite } from "./AceitarConvite";

type Props = { params: Promise<{ token: string }> };

export const metadata = { title: "Convite · AgendaDoca" };

type Convite = {
  empresa: string;
  email: string;
  papel: "admin" | "planejador" | "operador" | "portaria";
  fornecedor: string | null;
  situacao: "valido" | "aceito" | "expirado";
};

const PAPEIS = {
  admin: "Administrador (aprova pedidos, agenda, cadastra contas e configura)",
  planejador: "Planejador de materiais (agenda para os fornecedores sob sua responsabilidade)",
  operador: "Operador (chama o caminhão para a doca e libera a doca)",
  portaria: "Portaria (check-in e checkout)",
};

export default async function PaginaConvite({ params }: Props) {
  const { token } = await params;
  const supabase = await createClient();
  const [{ data }, { data: { user } }] = await Promise.all([
    supabase.rpc("convite_publico", { p_token: token }),
    supabase.auth.getUser(),
  ]);
  const convite = data as Convite | null;

  return (
    <main className="flex min-h-screen items-start justify-center px-4 py-10 sm:items-center">
      <div className="flex w-full max-w-md flex-col gap-5">
        <div className="flex items-center gap-3">
          <Logo />
          <span className="text-lg font-bold">AgendaDoca</span>
        </div>

        {!convite ? (
          <div className="cartao flex flex-col gap-2 p-6">
            <h1 className="text-2xl font-bold">Convite não encontrado</h1>
            <p className="text-apagado">Confira se o link está completo ou peça um novo ao administrador.</p>
          </div>
        ) : convite.situacao === "expirado" ? (
          <div className="cartao flex flex-col gap-2 p-6">
            <h1 className="text-2xl font-bold">Convite expirado</h1>
            <p className="text-apagado">Os convites valem 7 dias. Peça um novo ao administrador de {convite.empresa}.</p>
          </div>
        ) : convite.situacao === "aceito" ? (
          <div className="cartao flex flex-col gap-3 p-6">
            <h1 className="text-2xl font-bold">Convite já usado</h1>
            <p className="text-apagado">Se foi você, é só entrar no painel.</p>
            <Link href="/login" className="btn-marca self-start">
              Entrar no painel
            </Link>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              {convite.fornecedor ? (
                <>
                  <span className="text-sm text-apagado">Acesso para agendar entregas em</span>
                  <h1 className="text-2xl font-bold">{convite.empresa}</h1>
                  <span className="text-sm text-[#3E4C55]">Como fornecedor: {convite.fornecedor}</span>
                </>
              ) : (
                <>
                  <span className="text-sm text-apagado">Convite para a equipe de</span>
                  <h1 className="text-2xl font-bold">{convite.empresa}</h1>
                  <span className="text-sm text-[#3E4C55]">{PAPEIS[convite.papel]}</span>
                </>
              )}
            </div>
            <AceitarConvite
              token={token}
              emailConvite={convite.email}
              emailLogado={user?.email?.toLowerCase() ?? null}
              nomeLogado={(user?.user_metadata?.nome as string | undefined) ?? ""}
            />
          </>
        )}
      </div>
    </main>
  );
}
