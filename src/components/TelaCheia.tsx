"use client";

/** Botão que coloca a página em tela cheia (para a TV da portaria ou do pátio). */
export function TelaCheia() {
  return (
    <button
      type="button"
      onClick={() => {
        const el = document.getElementById("painel-tv");
        if (document.fullscreenElement) void document.exitFullscreen();
        else void el?.requestFullscreen?.();
      }}
      className="rounded-lg border border-white/30 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
    >
      Tela cheia
    </button>
  );
}
