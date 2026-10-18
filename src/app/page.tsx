import Link from "next/link";
import { Logo } from "@/components/Logo";

export default function Inicio() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-8 px-4 py-16">
      <div className="flex items-center gap-3">
        <Logo />
        <span className="text-xl font-bold">AgendaDoca</span>
      </div>
      <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
        Caminhão com hora marcada, doca sem fila.
      </h1>
      <p className="max-w-xl text-lg text-apagado">
        Transportadoras agendam por um link, o armazém aprova com um clique e a portaria registra chegada e saída.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link href="/cadastro" className="btn-marca">
          Criar conta grátis
        </Link>
        <Link href="/painel" className="btn-claro">
          Entrar no painel
        </Link>
        <Link href="/agendar/cd-principal" className="btn-claro">
          Ver link de agendamento (demo)
        </Link>
      </div>
    </main>
  );
}
