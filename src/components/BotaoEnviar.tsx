"use client";

import { useFormStatus } from "react-dom";

/** Botão de envio que mostra "Salvando…" enquanto a ação roda. `nome`/`valor` enviam qual botão foi clicado. */
export function BotaoEnviar({
  children,
  classe = "btn-marca",
  pendente = "Salvando…",
  nome,
  valor,
}: {
  children: React.ReactNode;
  classe?: string;
  pendente?: string;
  nome?: string;
  valor?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={classe} name={nome} value={valor}>
      {pending ? pendente : children}
    </button>
  );
}
