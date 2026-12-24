import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Logo } from "@/components/Logo";
import { sairDoPortal } from "./actions";
import { obterConta, obterUnidade } from "./conta";
import { NavPortal } from "./NavPortal";

type Props = { children: React.ReactNode; params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const unidade = await obterUnidade(slug);
  return { title: unidade ? `Agendamento · ${unidade.nome}` : "Agendamento" };
}

export default async function PortalLayout({ children, params }: Props) {
  const { slug } = await params;
  const unidade = await obterUnidade(slug);
  if (!unidade) notFound();
  const { conta } = await obterConta(slug);
  const fornecedor = conta.tipo === "fornecedor";

  return (
    <div className="flex min-h-screen flex-col">
      <header className="fundo-marca px-4 pt-5 text-chao">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 pb-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <Logo tamanho={30} classe="border border-white/30 bg-white/15" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-base font-bold">{unidade.nome}</span>
                <span className="truncate text-xs text-[#BFDBFE]">
                  {fornecedor ? conta.fornecedor_nome : "Agendamento de carga e descarga"}
                </span>
              </div>
            </div>
            {conta.tipo !== "anonimo" && (
              <form action={sairDoPortal}>
                <input type="hidden" name="slug" value={slug} />
                <button className="min-h-11 shrink-0 px-2 text-sm text-[#DBEAFE] underline-offset-2 hover:underline">Sair</button>
              </form>
            )}
          </div>
          {fornecedor && <NavPortal slug={slug} />}
        </div>
      </header>
      {children}
      {unidade.aviso_privacidade && (
        <footer className="mx-auto w-full max-w-3xl px-4 pb-6 pt-2 text-xs text-apagado">
          <b>Privacidade:</b> {unidade.aviso_privacidade}
        </footer>
      )}
    </div>
  );
}
