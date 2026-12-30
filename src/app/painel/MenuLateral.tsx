"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Papel } from "@/lib/papel";

const ICONES: Record<string, React.ReactNode> = {
  agenda: (
    <>
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M3 9h18M8 2v4M16 2v4" />
    </>
  ),
  solicitacoes: (
    <>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.5 5h13L22 12v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-7z" />
    </>
  ),
  portaria: (
    <>
      <path d="M1 6h13v11H1zM14 10h4l4 4v3h-8z" />
      <circle cx="5.5" cy="18.5" r="2" />
      <circle cx="17.5" cy="18.5" r="2" />
    </>
  ),
  agendamentos: (
    <>
      <path d="M9 11l2 2 4-4" />
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M8 2v4M16 2v4" />
    </>
  ),
  fornecedores: (
    <>
      <path d="M3 21V8l9-5 9 5v13" />
      <path d="M9 21v-6h6v6" />
    </>
  ),
  ocorrencias: (
    <>
      <path d="M12 3 2 20h20L12 3z" />
      <path d="M12 10v4M12 17h.01" />
    </>
  ),
  indicadores: (
    <>
      <path d="M3 3v18h18" />
      <path d="M7 15v3M12 10v8M17 6v12" />
    </>
  ),
  recebimento: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9 3h6v3H9zM9 13l2 2 4-4" />
    </>
  ),
  fiscal: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M9 15l2 2 4-4" />
    </>
  ),
  tv: (
    <>
      <rect x="2" y="4" width="20" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </>
  ),
  historico: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5M12 7v5l3 2" />
    </>
  ),
  configuracoes: (
    <>
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" />
      <path d="M1 14h6M9 8h6M17 16h6" />
    </>
  ),
};

type Item = { href: string; nome: string; icone: string; contador?: number };

export function MenuLateral({
  pendentes,
  ocorrencias,
  recebimento,
  fiscal,
  papel,
}: {
  pendentes: number;
  ocorrencias: number;
  recebimento: number;
  fiscal: number;
  papel: Papel;
}) {
  const caminho = usePathname();
  const itens: Item[] = {
    admin: [
      { href: "/painel/agenda", nome: "Agenda do dia", icone: "agenda" },
      { href: "/painel/solicitacoes", nome: "Solicitações", icone: "solicitacoes", contador: pendentes },
      { href: "/painel/portaria", nome: "Portaria", icone: "portaria" },
      { href: "/painel/fiscal", nome: "Fiscal", icone: "fiscal", contador: fiscal },
      { href: "/painel/recebimento", nome: "Recebimento", icone: "recebimento", contador: recebimento },
      { href: "/painel/agendamentos", nome: "Agendamentos", icone: "agendamentos" },
      { href: "/painel/ocorrencias", nome: "Ocorrências", icone: "ocorrencias", contador: ocorrencias },
      { href: "/painel/indicadores", nome: "Indicadores", icone: "indicadores" },
      { href: "/painel/fornecedores", nome: "Fornecedores", icone: "fornecedores" },
      { href: "/painel/historico", nome: "Histórico da portaria", icone: "historico" },
      { href: "/painel/tv", nome: "Painel de TV", icone: "tv" },
      { href: "/painel/configuracoes", nome: "Configurações", icone: "configuracoes" },
    ],
    planejador: [
      { href: "/painel/agenda", nome: "Agenda do dia", icone: "agenda" },
      { href: "/painel/agendamentos", nome: "Meus agendamentos", icone: "agendamentos" },
      { href: "/painel/fornecedores", nome: "Fornecedores", icone: "fornecedores" },
      { href: "/painel/ocorrencias", nome: "Ocorrências", icone: "ocorrencias", contador: ocorrencias },
      { href: "/painel/indicadores", nome: "Indicadores", icone: "indicadores" },
    ],
    operador: [
      { href: "/painel/agenda", nome: "Agenda do dia", icone: "agenda" },
      { href: "/painel/recebimento", nome: "Recebimento", icone: "recebimento", contador: recebimento },
      { href: "/painel/ocorrencias", nome: "Ocorrências", icone: "ocorrencias" },
      { href: "/painel/tv", nome: "Painel de TV", icone: "tv" },
    ],
    portaria: [
      { href: "/painel/portaria", nome: "Portaria", icone: "portaria" },
      { href: "/painel/historico", nome: "Histórico", icone: "historico" },
      { href: "/painel/tv", nome: "Painel de TV", icone: "tv" },
    ],
    fiscal: [
      { href: "/painel/agenda", nome: "Agenda do dia", icone: "agenda", contador: fiscal },
      { href: "/painel/fiscal", nome: "Fiscal", icone: "fiscal", contador: fiscal },
      { href: "/painel/recebimento", nome: "Recebimento", icone: "recebimento", contador: recebimento },
    ],
    assistente: [
      { href: "/painel/agenda", nome: "Agenda do dia", icone: "agenda", contador: recebimento },
      { href: "/painel/recebimento", nome: "Recebimento", icone: "recebimento", contador: recebimento },
    ],
  }[papel];

  return (
    // No celular os itens ficam numa faixa que rola para o lado; no computador, em coluna
    <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 md:mx-0 md:flex-col md:overflow-visible md:px-0 md:pb-0">
      {itens.map((item) => {
        const ativo = caminho.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={ativo ? "page" : undefined}
            className={`flex min-h-11 shrink-0 items-center gap-3 whitespace-nowrap rounded-lg px-3 text-[15px] ${
              ativo ? "bg-white/20 font-semibold text-white" : "text-[#DBEAFE] hover:bg-white/10"
            }`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {ICONES[item.icone]}
            </svg>
            {item.nome}
            {!!item.contador && (
              <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-xs font-bold text-marca-escuro">
                {item.contador}
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );
}
