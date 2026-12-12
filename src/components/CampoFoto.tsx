"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Props = {
  /** Nome do campo do formulário que recebe o caminho da foto no armazenamento */
  name: string;
  /** Pasta da empresa no armazenamento (id da empresa) */
  empresaId: string;
  rotulo?: string;
  obrigatoria?: boolean;
  /**
   * Foto que já existe (cadastro do motorista ou foto já tirada neste
   * agendamento): aparece na prévia e vale como foto do formulário,
   * sem precisar tirar outra. Tirar uma nova substitui.
   */
  existente?: { caminho: string; url: string } | null;
};

/** Reduz a foto para no máximo 900 px e JPEG (≈100–200 KB), para subir rápido pelo celular. */
async function comprimir(arquivo: File): Promise<Blob> {
  const bitmap = await createImageBitmap(arquivo);
  const escala = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * escala);
  canvas.height = Math.round(bitmap.height * escala);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, erro) =>
    canvas.toBlob((b) => (b ? ok(b) : erro(new Error("Falha ao processar a foto."))), "image/jpeg", 0.78),
  );
}

/**
 * Tira a foto (câmera do celular ou arquivo no computador), envia ao armazenamento da empresa
 * e guarda o caminho num campo escondido do formulário.
 */
export function CampoFoto({ name, empresaId, rotulo = "Foto", obrigatoria = false, existente = null }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const id = useId();
  const entrada = useRef<HTMLInputElement>(null);
  const [caminho, setCaminho] = useState("");
  const [previa, setPrevia] = useState<string | null>(null);
  const [estado, setEstado] = useState<"vazio" | "enviando" | "ok" | "erro">("vazio");
  const [aviso, setAviso] = useState(false);
  const escondido = useRef<HTMLInputElement>(null);

  // Foto nova tirada agora vence; sem ela, vale a foto já existente
  const caminhoEfetivo = caminho || existente?.caminho || "";
  const previaEfetiva = previa ?? existente?.url ?? null;
  const temFoto = estado === "ok" || (!!existente && estado !== "erro");

  // Não deixa enviar o formulário com a foto subindo, com erro ou (se obrigatória) sem foto
  useEffect(() => {
    const form = escondido.current?.form;
    if (!form) return;
    const conferir = (e: SubmitEvent) => {
      if (estado === "enviando" || (obrigatoria && !caminhoEfetivo)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setAviso(true);
      }
    };
    form.addEventListener("submit", conferir, true);
    return () => form.removeEventListener("submit", conferir, true);
  }, [estado, caminhoEfetivo, obrigatoria]);

  async function escolher(e: React.ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0];
    if (!arquivo) return;
    setEstado("enviando");
    setAviso(false);
    setCaminho("");
    try {
      const blob = await comprimir(arquivo);
      setPrevia(URL.createObjectURL(blob));
      const mes = new Date().toISOString().slice(0, 7);
      const path = `${empresaId}/${mes}/${crypto.randomUUID()}.jpg`;
      const { error } = await supabase.storage.from("fotos").upload(path, blob, { contentType: "image/jpeg" });
      if (error) throw error;
      setCaminho(path);
      setEstado("ok");
    } catch {
      setEstado("erro");
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">
        {rotulo}
        {obrigatoria ? " *" : ""}
      </span>
      <input ref={escondido} type="hidden" name={name} value={caminhoEfetivo} />
      <input
        ref={entrada}
        id={id}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={escolher}
        className="sr-only"
      />
      <div className="flex items-center gap-3">
        {previaEfetiva ? (
          <img src={previaEfetiva} alt="Foto do motorista" className="h-20 w-20 rounded-lg border border-linha object-cover" />
        ) : (
          <span className="flex h-20 w-20 items-center justify-center rounded-lg border border-dashed border-[#9CA3AF] text-2xl" aria-hidden="true">
            📷
          </span>
        )}
        <label htmlFor={id} className="btn-claro min-h-12 cursor-pointer">
          {temFoto || estado !== "vazio" ? "Tirar outra" : "Tirar foto"}
        </label>
      </div>
      {estado === "enviando" && <span className="text-sm text-apagado">Enviando foto…</span>}
      {estado === "ok" && <span className="text-sm font-semibold text-green-800">✓ Foto pronta</span>}
      {estado !== "ok" && existente && (
        <span className="text-sm font-semibold text-green-800">✓ Foto já cadastrada — tire outra só se precisar atualizar</span>
      )}
      {aviso && estado !== "erro" && (
        <span role="alert" className="text-sm font-semibold text-red-800">
          {estado === "enviando" ? "Aguarde a foto terminar de enviar." : "Tire a foto antes de continuar."}
        </span>
      )}
      {estado === "erro" && (
        <span role="alert" className="text-sm font-semibold text-red-800">
          Não foi possível enviar a foto. Tente de novo.
        </span>
      )}
    </div>
  );
}
