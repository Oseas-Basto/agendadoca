"use client";

import Link from "next/link";
import { useId } from "react";
import { useFormStatus } from "react-dom";
import { chamarParaDoca, trocarDoca } from "@/app/painel/actions";

function Enviar({ rotulo, classe }: { rotulo: string; classe: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={classe}>
      {pending ? "Salvando…" : rotulo}
    </button>
  );
}

/**
 * Escolhe a doca e chama o caminhão (ou troca a doca de quem já está nela).
 * A lista já vem filtrada: só docas ativas, livres, sem bloqueio e que atendem a operação.
 * O banco confere tudo de novo.
 */
export function ChamarDoca({
  id,
  origem,
  docasLivres,
  modo = "chamar",
  semDocaTexto = "Nenhuma doca livre agora",
  aguardaDocs = false,
  linkDocs,
}: {
  id: string;
  origem: string;
  docasLivres: { id: string; nome: string }[];
  modo?: "chamar" | "trocar";
  semDocaTexto?: string;
  /** Descarga cujos documentos ainda não foram conferidos: não pode ir para a doca. */
  aguardaDocs?: boolean;
  linkDocs?: string;
}) {
  const campoId = useId();
  if (aguardaDocs && modo === "chamar") {
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-900" role="status">
        Aguardando a conferência dos documentos.{" "}
        {linkDocs && (
          <Link href={linkDocs} className="underline">
            Abrir conferência
          </Link>
        )}
      </p>
    );
  }
  if (docasLivres.length === 0) {
    return (
      <p className="rounded-lg bg-chao px-3 py-2.5 text-sm font-semibold text-apagado" role="status">
        {semDocaTexto}
      </p>
    );
  }

  return (
    <form action={modo === "chamar" ? chamarParaDoca : trocarDoca} className="flex flex-wrap items-stretch gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="origem" value={origem} />
      <label className="sr-only" htmlFor={campoId}>
        {modo === "chamar" ? "Doca para chamar o caminhão" : "Nova doca"}
      </label>
      <select
        id={campoId}
        name="doca_id"
        required
        defaultValue={docasLivres.length === 1 ? docasLivres[0].id : ""}
        className="campo min-h-11 min-w-0 flex-[1_1_120px]"
      >
        {docasLivres.length > 1 && (
          <option value="" disabled>
            Escolha a doca
          </option>
        )}
        {docasLivres.map((d) => (
          <option key={d.id} value={d.id}>
            {d.nome}
          </option>
        ))}
      </select>
      <Enviar
        rotulo={modo === "chamar" ? "Chamar para a doca" : "Trocar"}
        classe={modo === "chamar" ? "btn-marca min-h-11 flex-[1_1_160px]" : "btn-claro min-h-11"}
      />
    </form>
  );
}
