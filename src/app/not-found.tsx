import Link from "next/link";
import { Logo } from "@/components/Logo";

export default function NaoEncontrado() {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 px-4">
      <Logo />
      <h1 className="text-2xl font-bold">Link não encontrado</h1>
      <p className="text-[#3E4C55]">
        Este endereço de agendamento não existe ou foi alterado pelo armazém. Peça o link atualizado a quem enviou.
      </p>
      <p className="text-sm text-apagado">
        É do armazém? O link certo aparece no painel, em <b>Configurações › Link e regras</b>.
      </p>
      <div>
        <Link href="/painel/configuracoes" className="btn-claro">
          Abrir configurações do painel
        </Link>
      </div>
    </main>
  );
}
