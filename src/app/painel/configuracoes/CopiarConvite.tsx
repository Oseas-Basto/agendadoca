"use client";

import { useEffect, useState } from "react";

/** Link do convite com o domínio atual: copiar ou mandar pelo WhatsApp. */
export function CopiarConvite({ token, empresa, fornecedor = false }: { token: string; empresa: string; fornecedor?: boolean }) {
  const [origem, setOrigem] = useState("");
  const [copiado, setCopiado] = useState(false);
  useEffect(() => setOrigem(window.location.origin), []);

  const link = `${origem}/convite/${token}`;
  const texto = fornecedor
    ? `Você recebeu acesso para agendar entregas em ${empresa} pelo AgendaDoca. Crie sua senha: ${link}`
    : `Você foi convidado para a equipe de ${empresa} no AgendaDoca. Crie seu acesso: ${link}`;

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setCopiado(false);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={copiar} className="btn-claro text-sm">
        {copiado ? "Copiado!" : "Copiar link"}
      </button>
      <a
        href={`https://wa.me/?text=${encodeURIComponent(texto)}`}
        target="_blank"
        rel="noreferrer"
        className="btn-claro text-sm"
      >
        Enviar no WhatsApp
      </a>
    </div>
  );
}
