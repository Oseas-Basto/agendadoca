"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * Busca de fornecedores ao vivo: filtra conforme digita (debounce curto),
 * atualizando o parâmetro ?q= sem recarregar a página e sem perder o
 * foco do campo. O botão Buscar continua funcionando (Enter também) e o
 * Limpar volta para a lista completa. O fornecedor aberto em edição
 * (?editar=) é preservado durante a digitação.
 */
export function BuscaFornecedor({ buscaInicial, editar }: { buscaInicial: string; editar: string | null }) {
  const router = useRouter();
  const [valor, setValor] = useState(buscaInicial);
  const ultimoEnviado = useRef(buscaInicial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Limpar (ou voltar no navegador) muda a busca por fora: acompanha.
  useEffect(() => {
    if (buscaInicial !== ultimoEnviado.current) {
      ultimoEnviado.current = buscaInicial;
      setValor(buscaInicial);
    }
  }, [buscaInicial]);

  function navegar(termo: string) {
    const limpo = termo.trim().slice(0, 120);
    ultimoEnviado.current = limpo;
    const params = new URLSearchParams();
    if (limpo) params.set("q", limpo);
    if (editar) params.set("editar", editar);
    const qs = params.toString();
    router.replace(qs ? `/painel/fornecedores?${qs}` : "/painel/fornecedores", { scroll: false });
  }

  function aoDigitar(novo: string) {
    setValor(novo);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => navegar(novo), 350);
  }

  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (timer.current) clearTimeout(timer.current);
        navegar(valor);
      }}
    >
      <label className="rotulo min-w-56 flex-1">
        Buscar fornecedor
        <input
          type="search"
          name="q"
          value={valor}
          onChange={(e) => aoDigitar(e.target.value)}
          placeholder="Nome, CNPJ, e-mail ou planejador"
          className="campo"
        />
      </label>
      <button type="submit" className="btn-escuro min-h-12">
        Buscar
      </button>
      {(buscaInicial || valor) && (
        <Link href="/painel/fornecedores" className="btn-claro min-h-12">
          Limpar
        </Link>
      )}
    </form>
  );
}
