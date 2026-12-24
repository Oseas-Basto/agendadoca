"use client";

import { useEffect, useState } from "react";

/** Mostra o link público completo (com o domínio atual) e copia com um clique. */
export function CopiarLink({ slug }: { slug: string }) {
  const [origem, setOrigem] = useState("");
  const [copiado, setCopiado] = useState(false);

  useEffect(() => setOrigem(window.location.origin), []);

  const link = `${origem}/agendar/${slug}`;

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
    <div className="flex flex-wrap items-center gap-3">
      <span className="min-w-0 font-mono text-base [overflow-wrap:anywhere] sm:text-lg">{link}</span>
      <div className="flex gap-2">
        <button type="button" onClick={copiar} className="btn bg-white text-marca-escuro hover:bg-ceu">
          {copiado ? "Copiado!" : "Copiar link"}
        </button>
        <a href={`/agendar/${slug}`} target="_blank" rel="noreferrer" className="btn border border-white/50 text-chao hover:bg-white/10">
          Abrir
        </a>
      </div>
    </div>
  );
}
