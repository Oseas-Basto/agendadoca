"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

async function comprimir(arquivo: File): Promise<Blob> {
  const bitmap = await createImageBitmap(arquivo);
  const escala = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * escala);
  canvas.height = Math.round(bitmap.height * escala);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, erro) =>
    canvas.toBlob((b) => (b ? ok(b) : erro(new Error("Falha ao processar a foto."))), "image/jpeg", 0.82),
  );
}

/** Tira ou escolhe várias fotos da ocorrência e envia ao armazenamento. */
export function EnviarFotos({ ocorrenciaId, empresaId }: { ocorrenciaId: string; empresaId: string }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const id = useId();
  const [legenda, setLegenda] = useState("");
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  async function escolher(e: React.ChangeEvent<HTMLInputElement>) {
    const arquivos = Array.from(e.target.files ?? []).slice(0, 20);
    e.target.value = "";
    if (!arquivos.length) return;
    setErro(null);
    let falhas = 0;
    for (const [i, arquivo] of arquivos.entries()) {
      setEnviando(`Enviando ${i + 1} de ${arquivos.length}…`);
      try {
        const blob = await comprimir(arquivo);
        const path = `${empresaId}/${ocorrenciaId}/${crypto.randomUUID()}.jpg`;
        const up = await supabase.storage.from("ocorrencias").upload(path, blob, { contentType: "image/jpeg" });
        if (up.error) throw up.error;
        const ins = await supabase
          .from("ocorrencia_fotos")
          .insert({ ocorrencia_id: ocorrenciaId, empresa_id: empresaId, path, legenda: legenda.trim().slice(0, 200) || null });
        if (ins.error) throw ins.error;
      } catch {
        falhas++;
      }
    }
    setEnviando(null);
    setLegenda("");
    if (falhas) setErro(`${falhas} ${falhas === 1 ? "foto não foi enviada" : "fotos não foram enviadas"}. Tente de novo.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-dashed border-[#9CA3AF] p-4">
      <label className="rotulo text-sm">
        Legenda (opcional, vale para as próximas fotos)
        <input value={legenda} onChange={(e) => setLegenda(e.target.value)} maxLength={200} placeholder="Ex.: palete 2, caixas amassadas" className="campo" />
      </label>
      <input id={id} type="file" accept="image/*" capture="environment" multiple onChange={escolher} className="sr-only" />
      <label htmlFor={id} className={`btn-escuro min-h-12 cursor-pointer self-start ${enviando ? "pointer-events-none opacity-60" : ""}`}>
        📷 Tirar ou escolher fotos
      </label>
      {enviando && <span className="text-sm text-apagado">{enviando}</span>}
      {erro && (
        <span role="alert" className="text-sm font-semibold text-red-800">
          {erro}
        </span>
      )}
    </div>
  );
}
