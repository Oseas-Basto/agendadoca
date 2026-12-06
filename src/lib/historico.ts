import type { createClient } from "@/lib/supabase/server";
import { limitesDoDia } from "@/lib/datas";

export type Registro = {
  id: string;
  origem: "agendamento" | "entrada";
  tipo: string;
  codigo: string | null;
  placa: string | null;
  pessoa: string | null;
  empresa: string | null;
  destino: string | null;
  entrada: string;
  saida: string | null;
  foto: string | null;
  status: string | null;
};

export const TIPOS_REGISTRO: Record<string, string> = {
  descarga: "Entrega agendada",
  carga: "Retirada agendada",
  veiculo_sem_agendamento: "Veículo sem agendamento",
  outra_entrega: "Entregador / outra entrega",
  visitante: "Visitante",
};

/** Entradas e saídas registradas pela portaria no período (agendamentos com check-in e entradas avulsas). */
export async function lerHistorico(
  supabase: Awaited<ReturnType<typeof createClient>>,
  de: string,
  ate: string,
  busca: string,
  filtro: "todos" | "agendados" | "avulsos",
): Promise<Registro[]> {
  const ini = new Date(limitesDoDia(de).de).toISOString();
  const fim = new Date(limitesDoDia(ate).ate).toISOString();

  const [{ data: ags }, { data: ents }] = await Promise.all([
    filtro === "avulsos"
      ? Promise.resolve({ data: [] as never[] })
      : supabase
          .from("agendamentos")
          .select(
            "id, codigo, operacao, placa, motorista_nome, fornecedor, transportadora_nome, chegou_em, saiu_em, foto_motorista, status, docas(nome), transportadoras!agendamentos_transportadora_id_fkey(nome)",
          )
          .gte("chegou_em", ini)
          .lt("chegou_em", fim)
          .order("chegou_em", { ascending: false })
          .limit(2000),
    filtro === "agendados"
      ? Promise.resolve({ data: [] as never[] })
      : supabase
          .from("entradas")
          .select("id, tipo, placa, pessoa_nome, empresa_origem, setor, entrada_em, saida_em, foto")
          .gte("entrada_em", ini)
          .lt("entrada_em", fim)
          .order("entrada_em", { ascending: false })
          .limit(2000),
  ]);

  const lista: Registro[] = [
    ...((ags ?? []) as unknown as {
      id: string;
      codigo: string;
      operacao: string;
      placa: string | null;
      motorista_nome: string | null;
      fornecedor: string | null;
      transportadora_nome: string | null;
      chegou_em: string;
      saiu_em: string | null;
      foto_motorista: string | null;
      status: string;
      docas: { nome: string } | null;
      transportadoras: { nome: string } | null;
    }[]).map((a) => ({
      id: a.id,
      origem: "agendamento" as const,
      tipo: a.operacao,
      codigo: a.codigo,
      placa: a.placa,
      pessoa: a.motorista_nome,
      empresa: [a.transportadoras?.nome ?? a.transportadora_nome, a.fornecedor].filter(Boolean).join(" · ") || null,
      destino: a.docas?.nome ?? null,
      entrada: a.chegou_em,
      saida: a.saiu_em,
      foto: a.foto_motorista,
      status: a.status,
    })),
    ...((ents ?? []) as {
      id: string;
      tipo: string;
      placa: string | null;
      pessoa_nome: string;
      empresa_origem: string | null;
      setor: string;
      entrada_em: string;
      saida_em: string | null;
      foto: string | null;
    }[]).map((e) => ({
      id: e.id,
      origem: "entrada" as const,
      tipo: e.tipo,
      codigo: null,
      placa: e.placa,
      pessoa: e.pessoa_nome,
      empresa: e.empresa_origem,
      destino: e.setor,
      entrada: e.entrada_em,
      saida: e.saida_em,
      foto: e.foto,
      status: null,
    })),
  ];

  const limpar = (s: string | null) => (s ?? "").normalize("NFD").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const termo = limpar(busca);
  return lista
    .filter((r) => !termo || [r.placa, r.pessoa, r.empresa, r.codigo, r.destino].some((c) => limpar(c).includes(termo)))
    .sort((a, b) => b.entrada.localeCompare(a.entrada));
}
