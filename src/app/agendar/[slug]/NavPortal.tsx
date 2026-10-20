"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavPortal({ slug }: { slug: string }) {
  const caminho = usePathname();
  const base = `/agendar/${slug}`;
  const itens = [
    { href: base, nome: "Agendar", ativo: caminho === base },
    { href: `${base}/agendamentos`, nome: "Meus agendamentos", ativo: caminho.startsWith(`${base}/agendamentos`) },
    { href: `${base}/transportadoras`, nome: "Transportadoras", ativo: caminho.startsWith(`${base}/transportadoras`) },
  ];
  return (
    <nav aria-label="Portal do fornecedor" className="-mx-4 flex gap-1 overflow-x-auto px-4">
      {itens.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={i.ativo ? "page" : undefined}
          className={`flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-semibold ${
            i.ativo ? "bg-[#34434B] text-white" : "text-[#D4D8DC] hover:bg-[#222D33]"
          }`}
        >
          {i.nome}
        </Link>
      ))}
    </nav>
  );
}
