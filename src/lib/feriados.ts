/**
 * Feriados nacionais oficiais do Brasil (decisão de 24/12/2026: só os
 * oficiais — Carnaval e Corpus Christi, pontos facultativos, ficam abertos).
 * Espelho da função feriado_nacional() da migration 0029, que fecha o dia
 * no banco; aqui serve para marcar o calendário e explicar o dia fechado.
 */

const FIXOS: Record<string, string> = {
  "01-01": "Confraternização Universal",
  "04-21": "Tiradentes",
  "05-01": "Dia do Trabalhador",
  "09-07": "Independência do Brasil",
  "10-12": "Nossa Senhora Aparecida",
  "11-02": "Finados",
  "11-15": "Proclamação da República",
  "11-20": "Dia da Consciência Negra",
  "12-25": "Natal",
};

/** Domingo de Páscoa pelo algoritmo gregoriano (computus). */
function pascoa(ano: number): string {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

function somarDiasISO(dataISO: string, dias: number): string {
  const [ano, mes, dia] = dataISO.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia + dias));
  return d.toISOString().slice(0, 10);
}

/** Nome do feriado nacional oficial da data (AAAA-MM-DD), ou null. */
export function feriadoNacional(dataISO: string): string | null {
  const fixo = FIXOS[dataISO.slice(5)];
  if (fixo) return fixo;
  const ano = Number(dataISO.slice(0, 4));
  if (dataISO === somarDiasISO(pascoa(ano), -2)) return "Sexta-feira Santa";
  return null;
}
