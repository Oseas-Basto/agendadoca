/** Só aceita destinos do próprio site (bloqueia "/\evil.com", "//evil.com", tabs etc.). */
export function destinoSeguro(next: string | null, origem: string): string {
  try {
    const alvo = new URL(next ?? "/", origem);
    return alvo.origin === origem ? alvo.pathname + alvo.search : "/";
  } catch {
    return "/";
  }
}

/** Acrescenta ?erro=link (ou &erro=link) ao destino. */
export function comErroDeLink(destino: string): string {
  return destino + (destino.includes("?") ? "&" : "?") + "erro=link";
}
