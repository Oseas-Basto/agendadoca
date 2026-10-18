// Datas sempre no fuso da operação. O Brasil não tem mais horário de verão,
// então o deslocamento de São Paulo é fixo em -03:00.
export const FUSO = "America/Sao_Paulo";
const OFFSET = "-03:00";

/** "2026-10-15" para hoje em São Paulo. */
export function hojeISO(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date());
}

/** Soma dias a uma data "AAAA-MM-DD". */
export function somarDias(dia: string, n: number): string {
  const [a, m, d] = dia.split("-").map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function diaValido(dia: string | undefined): dia is string {
  return !!dia && /^\d{4}-\d{2}-\d{2}$/.test(dia) && !Number.isNaN(Date.parse(dia));
}

/** Intervalo [início, fim) do dia em São Paulo, em ISO, para filtrar no banco. */
export function limitesDoDia(dia: string): { de: string; ate: string } {
  return { de: `${dia}T00:00:00${OFFSET}`, ate: `${somarDias(dia, 1)}T00:00:00${OFFSET}` };
}

export function hora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" }).format(
    new Date(iso),
  );
}

/** "qua., 15 de out." */
export function diaCurto(dia: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(`${dia}T12:00:00Z`));
}

/** "Quarta-feira, 15 de outubro" */
export function diaLongo(dia: string): string {
  const s = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${dia}T12:00:00Z`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Partes para o seletor de dia do link público: "Qui" e "16". */
export function partesDoDia(dia: string): { semana: string; numero: string } {
  const semana = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short" })
    .format(new Date(`${dia}T12:00:00Z`))
    .replace(".", "");
  return { semana: semana.charAt(0).toUpperCase() + semana.slice(1), numero: String(Number(dia.slice(8, 10))) };
}

export function diaDoISO(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date(iso));
}

/** "há 5 min", "há 3 h", "há 2 dias" */
export function haQuanto(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return `há ${d} ${d === 1 ? "dia" : "dias"}`;
}
