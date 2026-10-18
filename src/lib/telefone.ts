export function soDigitos(s: string) {
  return s.replace(/\D/g, "");
}

/** WhatsApp com código do país (55) para o envio de mensagens. */
export function zapComPais(s: string) {
  const d = soDigitos(s).replace(/^0+/, ""); // "011 98765-4321" → "11987654321"
  return /^55\d{10,11}$/.test(d) ? d : "55" + d;
}

/** Telefone válido: DDD + número (10 ou 11 dígitos), com ou sem o 55 do país. */
export function zapValido(s: string) {
  return /^55\d{10,11}$/.test(zapComPais(s));
}

/** 5511987654321 → (11) 98765-4321 */
export function formatarZap(d: string) {
  const n = d.replace(/^55(?=\d{10,11}$)/, "");
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  return d;
}
