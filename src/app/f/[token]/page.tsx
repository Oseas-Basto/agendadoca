import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { buscarLinkAtivo, mascararEmail } from "@/lib/acesso-fornecedor";
import { createAdminClient } from "@/lib/supabase/admin";
import { AcessoFornecedor } from "./AcessoFornecedor";

type Props = { params: Promise<{ token: string }> };

export const metadata: Metadata = {
  title: "Acesso do fornecedor · AgendaDoca",
  robots: { index: false, follow: false },
};

/**
 * Link permanente do fornecedor (/f/<token>): identifica a fábrica e o
 * fornecedor e pede o código enviado ao e-mail cadastrado. Link
 * desconhecido, revogado ou de fornecedor inativo mostra a mesma
 * mensagem, sem revelar qual é o caso.
 */
export default async function PaginaLinkFornecedor({ params }: Props) {
  const { token } = await params;
  const admin = createAdminClient();
  const link = admin ? await buscarLinkAtivo(admin, token) : null;
  const valido = !!link && link.fornecedorAtivo && !!link.emailAcesso;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="fundo-marca px-4 py-5 text-chao">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <Logo tamanho={30} classe="border border-white/30 bg-white/15" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-base font-bold">{valido ? link.empresaNome : "AgendaDoca"}</span>
            <span className="truncate text-xs text-[#BFDBFE]">Agendamento de carga e descarga</span>
          </div>
        </div>
      </header>

      {valido ? (
        <AcessoFornecedor
          token={token}
          empresaNome={link.empresaNome}
          fornecedorNome={link.fornecedorNome}
          emailMascarado={mascararEmail(link.emailAcesso as string)}
        />
      ) : (
        <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-4 py-10">
          <h1 className="text-2xl font-bold">Este link não está mais válido</h1>
          <p className="text-[#475467]">
            O link de acesso pode ter sido revogado ou substituído pelo armazém. Peça um novo link a quem cadastrou a
            sua empresa e tente de novo.
          </p>
        </main>
      )}
    </div>
  );
}
