"use client";

import { useFormStatus } from "react-dom";
import { mudarStatus } from "@/app/painel/actions";
import type { Status } from "@/lib/tipos";

function Enviar({ rotulo, classe }: { rotulo: string; classe: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={classe}>
      {pending ? "Salvando…" : rotulo}
    </button>
  );
}

/** Formulário de um botão só que muda o status de um agendamento. */
export function BotaoStatus({
  id,
  status,
  rotulo,
  origem,
  classe = "btn-marca w-full",
}: {
  id: string;
  status: Status;
  rotulo: string;
  origem: string;
  classe?: string;
}) {
  return (
    <form action={mudarStatus}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <input type="hidden" name="origem" value={origem} />
      <Enviar rotulo={rotulo} classe={classe} />
    </form>
  );
}
