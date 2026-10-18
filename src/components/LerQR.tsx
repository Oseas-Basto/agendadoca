"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Detector = { detect: (fonte: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (opcoes: { formats: string[] }) => Detector;

/**
 * Lê o QR code do comprovante com a câmera e busca o agendamento na portaria.
 * Usa o leitor nativo do navegador (Chrome/Edge no Android e no computador).
 */
export function LerQR() {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!aberto) return;
    const Ctor = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (!Ctor) {
      setErro("Este navegador não lê QR code. Digite o código (ex.: AG-1234) na busca.");
      return;
    }
    let fluxo: MediaStream | null = null;
    let parar = false;
    const detector = new Ctor({ formats: ["qr_code"] });
    (async () => {
      try {
        fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!video.current) return;
        video.current.srcObject = fluxo;
        await video.current.play();
        while (!parar) {
          const lidos = await detector.detect(video.current).catch(() => []);
          const texto = lidos[0]?.rawValue?.trim();
          if (texto) {
            const codigo = texto.match(/AG-\d+/i)?.[0]?.toUpperCase() ?? texto.slice(0, 40);
            setAberto(false);
            router.push(`/painel/portaria?aba=esperados&q=${encodeURIComponent(codigo)}`);
            return;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        setErro("Não foi possível abrir a câmera. Libere o acesso à câmera ou digite o código.");
      }
    })();
    return () => {
      parar = true;
      fluxo?.getTracks().forEach((t) => t.stop());
    };
  }, [aberto, router]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setErro(null);
          setAberto(true);
        }}
        className="btn-claro min-h-12"
      >
        Ler QR code
      </button>
      {aberto && (
        <div role="dialog" aria-modal="true" aria-label="Ler QR code" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/90 p-4">
          {erro ? (
            <p className="max-w-sm rounded-lg bg-white p-4 text-center font-semibold">{erro}</p>
          ) : (
            <>
              <video ref={video} muted playsInline className="max-h-[70vh] w-full max-w-md rounded-xl bg-black" />
              <p className="text-white">Aponte a câmera para o QR code do comprovante</p>
            </>
          )}
          <button type="button" onClick={() => setAberto(false)} className="btn min-h-12 bg-white text-ink">
            Fechar
          </button>
        </div>
      )}
    </>
  );
}
