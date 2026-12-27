"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export type ItemFornecedor = {
  id: string;
  /** Nome, e-mail e planejador já normalizados (sem acento, minúsculas). */
  texto: string;
  cnpj: string;
  /** Fornecedor aberto em edição: nunca some durante a busca. */
  aberto: boolean;
  conteudo: ReactNode;
};

function normalizar(texto: string) {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Busca de fornecedores ao vivo, filtrando no próprio navegador conforme
 * digita — sem navegar nem depender de recarregar a lista do servidor
 * (a versão anterior atualizava o ?q= via router e o cache do cliente
 * podia manter a lista antiga na tela, e o Limpar não apagava o campo).
 * O ?q= da URL acompanha a digitação só para o link continuar
 * compartilhável. O fornecedor aberto em edição (?editar=) fica visível.
 */
export function BuscaFornecedor({
  buscaInicial,
  editar,
  itens,
}: {
  buscaInicial: string;
  editar: string | null;
  itens: ItemFornecedor[];
}) {
  const [valor, setValor] = useState(buscaInicial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function sincronizarUrl(termo: string) {
    const limpo = termo.trim().slice(0, 120);
    const params = new URLSearchParams();
    if (limpo) params.set("q", limpo);
    if (editar) params.set("editar", editar);
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `/painel/fornecedores?${qs}` : "/painel/fornecedores");
  }

  function aoDigitar(novo: string) {
    setValor(novo);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => sincronizarUrl(novo), 350);
  }

  function limpar() {
    if (timer.current) clearTimeout(timer.current);
    setValor("");
    sincronizarUrl("");
  }

  const termo = normalizar(valor);
  const termoDigitos = valor.replace(/\D/g, "");
  const visiveis = itens.filter(
    (item) =>
      item.aberto || !termo || item.texto.includes(termo) || (!!termoDigitos && item.cnpj.includes(termoDigitos)),
  );
  const encontrados = itens.filter(
    (item) => !termo || item.texto.includes(termo) || (!!termoDigitos && item.cnpj.includes(termoDigitos)),
  ).length;

  return (
    <>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (timer.current) clearTimeout(timer.current);
          sincronizarUrl(valor);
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
        {valor && (
          <button type="button" onClick={limpar} className="btn-claro min-h-12">
            Limpar
          </button>
        )}
      </form>

      <p className="text-sm text-apagado" role="status">
        {termo
          ? `${encontrados} ${encontrados === 1 ? "fornecedor encontrado" : "fornecedores encontrados"} para “${valor.trim()}”.`
          : `${itens.length} ${itens.length === 1 ? "fornecedor cadastrado" : "fornecedores cadastrados"}. Abra um por vez em “Editar”.`}
      </p>

      {termo && visiveis.length === 0 && (
        <p className="cartao p-6 text-center text-apagado">
          Nenhum fornecedor com esse termo. Confira a escrita ou limpe a busca.
        </p>
      )}

      {itens.map((item) => (
        <div key={item.id} className={visiveis.includes(item) ? "contents" : "hidden"}>
          {item.conteudo}
        </div>
      ))}
    </>
  );
}
