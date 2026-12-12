import type { createClient } from "@/lib/supabase/server";
import { diaCurto, diaDoISO, hora, limitesDoDia } from "@/lib/datas";
import { SELECT_ANTECIPADA, type ChegadaAntecipada } from "@/lib/antecipadas";

export type Registro = {
  id: string;
  origem: "agendamento" | "entrada" | "antecipada";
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
  /** Linha de detalhe pronta (chegada antecipada: decisão, quem decidiu, motivo) */
  detalhe?: string | null;
};

export const TIPOS_REGISTRO: Record<string, string> = {
  descarga: "Entrega agendada",
  carga: "Retirada agendada",
  veiculo_sem_agendamento: "Veículo sem agendamento",
  outra_entrega: "Entregador / outra entrega",
  visitante: "Visitante",
  chegada_antecipada: "Chegada antecipada",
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

  const [{ data: ags }, { data: ents }, casosRes] = await Promise.all([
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
    // Casos de chegada antecipada registrados no período (auditoria completa)
    filtro === "avulsos"
      ? Promise.resolve({ data: [] as never[], error: null })
      : supabase
          .from("chegadas_antecipadas")
          .select(SELECT_ANTECIPADA)
          .gte("registrado_em", ini)
          .lt("registrado_em", fim)
          .order("registrado_em", { ascending: false })
          .limit(2000),
  ]);

  // Código/fornecedor do agendamento e nomes de quem registrou/decidiu,
  // em consultas simples separadas (sem embed)
  const casos = (casosRes.error ? [] : ((casosRes.data ?? []) as unknown as ChegadaAntecipada[]));
  const [agsCaso, nomesCaso] = await Promise.all([
    casos.length
      ? supabase.from("agendamentos").select("id, codigo, fornecedor").in("id", [...new Set(casos.map((c) => c.agendamento_id))])
      : Promise.resolve({ data: [] as never[] }),
    casos.length
      ? supabase
          .from("usuarios")
          .select("id, nome")
          .in("id", [...new Set(casos.flatMap((c) => [c.registrado_por, c.decidido_por]).filter(Boolean) as string[])])
      : Promise.resolve({ data: [] as never[] }),
  ]);
  const agPorId = new Map(
    ((agsCaso.data ?? []) as { id: string; codigo: string; fornecedor: string | null }[]).map((a) => [a.id, a]),
  );
  const nomePorId = new Map(((nomesCaso.data ?? []) as { id: string; nome: string }[]).map((u) => [u.id, u.nome]));
  const quando = (iso: string) => `${diaCurto(diaDoISO(iso))} às ${hora(iso)}`;
  const registrosAntecipadas: Registro[] = casos.map((c) => {
    const ag = agPorId.get(c.agendamento_id);
    const registrou = c.registrado_por ? nomePorId.get(c.registrado_por) : null;
    const decidiu = c.decidido_por ? nomePorId.get(c.decidido_por) : null;
    const desfecho =
      c.status === "aguardando"
        ? "aguardando decisão do recebimento"
        : c.status === "encaixado"
          ? `encaixado na agenda do dia${c.encaixado_para ? ` (${quando(c.encaixado_para)})` : ""}` +
            `${decidiu ? ` por ${decidiu}` : ""}${c.decidido_em ? ` em ${quando(c.decidido_em)}` : ""}`
          : `recusado pelo recebimento${decidiu ? ` (${decidiu})` : ""}` +
            `${c.decidido_em ? ` em ${quando(c.decidido_em)}` : ""}` +
            `${c.motivo_recusa ? `: ${c.motivo_recusa}` : ""} · agendamento mantido para a data original`;
    return {
      id: c.id,
      origem: "antecipada" as const,
      tipo: "chegada_antecipada",
      codigo: ag?.codigo ?? null,
      placa: c.placa,
      pessoa: c.motorista_nome,
      empresa: [c.transportadora_nome, ag?.fornecedor].filter(Boolean).join(" · ") || null,
      destino: null,
      entrada: c.registrado_em,
      saida: null,
      foto: c.foto,
      status: c.status,
      detalhe:
        `Agendado para ${quando(c.agendado_para)} · chegou antecipado` +
        `${registrou ? ` · registrado por ${registrou}` : ""} · ${desfecho}`,
    };
  });

  const lista: Registro[] = [
    ...registrosAntecipadas,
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

  const limpar = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const termo = limpar(busca);
  return lista
    .filter((r) => !termo || [r.placa, r.pessoa, r.empresa, r.codigo, r.destino, r.detalhe].some((c) => limpar(c).includes(termo)))
    .sort((a, b) => b.entrada.localeCompare(a.entrada));
}
