import type { createClient } from "@/lib/supabase/server";
import { diaCurto, diaDoISO, hojeISO, hora, somarDias } from "@/lib/datas";
import type { Papel } from "@/lib/papel";

/**
 * Chegada antecipada: veículo agendado para uma data futura que chegou
 * antes. A portaria registra, o recebimento decide (encaixar na agenda do
 * dia ou recusar). Ver migration 0027.
 */

export type StatusAntecipada = "aguardando" | "encaixado" | "recusado";

export type ChegadaAntecipada = {
  id: string;
  agendamento_id: string;
  status: StatusAntecipada;
  agendado_para: string;
  placa: string | null;
  motorista_nome: string | null;
  transportadora_nome: string | null;
  foto: string | null;
  registrado_por: string | null;
  registrado_em: string;
  decidido_por: string | null;
  decidido_em: string | null;
  motivo_recusa: string | null;
  encaixado_para: string | null;
};

export const SELECT_ANTECIPADA =
  "id, agendamento_id, status, agendado_para, placa, motorista_nome, transportadora_nome, foto, " +
  "registrado_por, registrado_em, decidido_por, decidido_em, motivo_recusa, encaixado_para";

/** Quem decide o caso: o recebimento (operador, fiscal) e o admin. A portaria só registra. */
export function podeDecidirAntecipada(papel: Papel | null): boolean {
  return papel === "admin" || papel === "operador" || papel === "fiscal";
}

/** "amanhã, sáb., 13 de dez. às 07:00" / "seg., 15 de dez. às 14:00" */
export function quandoAgendado(inicioISO: string): string {
  const dia = diaDoISO(inicioISO);
  const hoje = hojeISO();
  const prefixo = dia === somarDias(hoje, 1) ? "amanhã, " : dia === hoje ? "hoje, " : "";
  return `${prefixo}${diaCurto(dia)} às ${hora(inicioISO)}`;
}

/**
 * Casos aguardando decisão + os decididos hoje (para a portaria ver o
 * desfecho). Se a migration 0027 ainda não rodou, devolve lista vazia em
 * vez de quebrar a tela.
 */
export async function lerCasosAntecipadas(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<ChegadaAntecipada[]> {
  const { data, error } = await supabase
    .from("chegadas_antecipadas")
    .select(SELECT_ANTECIPADA)
    .or(`status.eq.aguardando,decidido_em.gte.${new Date(`${hojeISO()}T00:00:00-03:00`).toISOString()}`)
    .order("registrado_em", { ascending: false })
    .limit(100);
  if (error) return [];
  return (data ?? []) as unknown as ChegadaAntecipada[];
}

/** Caso mais recente de cada agendamento (aguardando tem prioridade na prática, pois é o último). */
export function casoPorAgendamento(casos: ChegadaAntecipada[]): Map<string, ChegadaAntecipada> {
  const mapa = new Map<string, ChegadaAntecipada>();
  for (const c of casos) {
    if (!mapa.has(c.agendamento_id)) mapa.set(c.agendamento_id, c);
  }
  return mapa;
}

/** Nomes de quem registrou/decidiu, por id de usuário da equipe. */
export async function nomesDaEquipe(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ids: (string | null | undefined)[],
): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((i): i is string => !!i))];
  if (!unicos.length) return new Map();
  const { data } = await supabase.from("usuarios").select("id, nome").in("id", unicos);
  return new Map(((data ?? []) as { id: string; nome: string }[]).map((u) => [u.id, u.nome]));
}
