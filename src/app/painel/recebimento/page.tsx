import Link from "next/link";
import { AutoAtualizar } from "@/components/AutoAtualizar";
import { AvisoErro } from "@/components/AvisoErro";
import { SeloPrioridade } from "@/components/SeloPrioridade";
import { hora } from "@/lib/datas";
import { exigirPapel, PAPEIS_RECEBIMENTO, type Papel } from "@/lib/papel";
import { haTempo } from "@/lib/patio";
import { docsLiberados, ETAPA_POR_ID, etapasDisponiveis, quemFaz, type DocsStatus, type EtapaFeita, type EtapaId } from "@/lib/recebimento";
import { createClient } from "@/lib/supabase/server";
import { nomeTransportadora } from "@/lib/tipos";

export const metadata = { title: "Recebimento · AgendaDoca" };

type Props = { searchParams: Promise<{ erro?: string }> };

type Linha = {
  id: string;
  codigo: string;
  status: "chegou" | "em_doca" | "liberado" | "concluido";
  placa: string | null;
  motorista_nome: string | null;
  fornecedor: string | null;
  transportadora_nome: string | null;
  transportadoras: { nome: string } | null;
  docas: { nome: string } | null;
  qtd_paletes: number | null;
  prioritaria: boolean;
  precisa_liberacao: boolean;
  chegou_em: string | null;
  em_doca_em: string | null;
  docs_status: DocsStatus;
  docs_em: string | null;
  notas_fiscais: { numero: string | null }[] | null;
};

type Secao = {
  id: string;
  titulo: string;
  dica: string;
  itens: Linha[];
  /** Quem trabalha nesta seção (para ordenar e destacar para cada papel) */
  papeis: Papel[];
};

function Cartao({
  a,
  feitas,
  secao,
  motivo,
}: {
  a: Linha;
  feitas: Map<EtapaId, EtapaFeita>;
  secao: string;
  motivo?: string | null;
}) {
  const notas = (a.notas_fiscais ?? []).map((n) => n.numero).filter(Boolean).join(", ");
  const proximas = etapasDisponiveis(feitas);
  const marco = secao === "docs" || secao === "pendencia" || secao === "doca" ? a.chegou_em : (a.em_doca_em ?? a.chegou_em);
  return (
    <Link
      href={`/painel/recebimento/${a.id}`}
      className={`cartao flex min-w-0 flex-col gap-2 border-l-4 p-4 hover:bg-chao ${
        secao === "pendencia" ? "border-l-red-700" : a.prioritaria ? "border-l-red-700" : "border-l-marca"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-lg font-semibold">{a.placa ?? "—"}</span>
          <SeloPrioridade prioritaria={a.prioritaria} />
        </span>
        <span className="text-xs text-apagado">{marco ? haTempo(marco) : ""}</span>
      </div>
      <span className="text-sm">
        {a.fornecedor ?? "Fornecedor a informar"}
        {nomeTransportadora(a as never) ? ` · ${nomeTransportadora(a as never)}` : ""}
      </span>
      <span className="text-sm text-apagado">
        {a.codigo}
        {a.qtd_paletes != null ? ` · ${a.qtd_paletes} paletes` : ""}
        {notas ? ` · NF ${notas}` : ""}
        {a.docas?.nome && a.status !== "chegou" ? ` · ${a.docas.nome}` : ""}
      </span>
      {secao === "pendencia" && motivo && (
        <span className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
          <b>Pendência:</b> {motivo}
        </span>
      )}
      {secao === "docs" && <span className="text-sm font-semibold text-amber-900">Conferir COA, pedido, flags e impostos →</span>}
      {secao === "doca" && (
        <span className="text-sm font-semibold text-green-800">
          Documentos {a.docs_status === "dispensada" ? "dispensados" : "OK"} · o operador chama para a doca
        </span>
      )}
      {(secao === "recebimento" || secao === "pos") && (
        <span className="text-sm font-semibold text-ink">
          {proximas.length
            ? `Próximo: ${proximas
                .slice(0, 2)
                .map((id) => `${ETAPA_POR_ID[id].rotulo} (${quemFaz(ETAPA_POR_ID[id])})`)
                .join(" · ")}`
            : "Protocolo completo"}
        </span>
      )}
      {secao !== "docs" && secao !== "pendencia" && secao !== "doca" && (
        <span className="flex flex-wrap gap-1" aria-label="Etapas feitas">
          {[...feitas.values()]
            .sort((x, y) => x.em.localeCompare(y.em))
            .map((e) => (
              <span key={e.etapa} className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-900">
                {ETAPA_POR_ID[e.etapa].rotulo} {hora(e.em)}
              </span>
            ))}
        </span>
      )}
    </Link>
  );
}

export default async function Recebimento({ searchParams }: Props) {
  const { erro } = await searchParams;
  const papel = await exigirPapel(PAPEIS_RECEBIMENTO);
  const supabase = await createClient();
  const desde = new Date(Date.now() - 7 * 86_400_000).toISOString();

  const { data, error } = await supabase
    .from("agendamentos")
    .select(
      "id, codigo, status, placa, motorista_nome, fornecedor, transportadora_nome, qtd_paletes, prioritaria, precisa_liberacao, chegou_em, em_doca_em, docs_status, docs_em, transportadoras!agendamentos_transportadora_id_fkey(nome), docas(nome), notas_fiscais(numero)",
    )
    .eq("operacao", "descarga")
    .in("status", ["chegou", "em_doca", "liberado", "concluido"])
    .gte("chegou_em", desde)
    .order("chegou_em")
    .limit(300);
  const linhas = (data ?? []) as unknown as Linha[];
  const ids = linhas.map((l) => l.id);

  const [{ data: etapasData }, { data: confData }] = await Promise.all([
    ids.length
      ? supabase.from("etapas_recebimento").select("agendamento_id, etapa, em, responsavel").in("agendamento_id", ids)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase
          .from("conferencias_docs")
          .select("agendamento_id, resultado, observacao, em")
          .in("agendamento_id", linhas.filter((l) => l.docs_status === "pendencia").map((l) => l.id))
          .order("em", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);

  const etapas = new Map<string, Map<EtapaId, EtapaFeita>>();
  for (const e of (etapasData ?? []) as { agendamento_id: string; etapa: EtapaId; em: string; responsavel: string }[]) {
    if (!etapas.has(e.agendamento_id)) etapas.set(e.agendamento_id, new Map());
    etapas.get(e.agendamento_id)!.set(e.etapa, { etapa: e.etapa, em: e.em, responsavel: e.responsavel });
  }
  const motivos = new Map<string, string>();
  for (const c of (confData ?? []) as { agendamento_id: string; resultado: string; observacao: string | null }[]) {
    if (c.resultado === "pendencia" && c.observacao && !motivos.has(c.agendamento_id)) motivos.set(c.agendamento_id, c.observacao);
  }

  const feitasDe = (id: string) => etapas.get(id) ?? new Map<EtapaId, EtapaFeita>();
  const tem = (id: string, e: EtapaId) => feitasDe(id).has(e);
  const prio = (a: Linha, b: Linha) =>
    Number(b.prioritaria) - Number(a.prioritaria) || (a.chegou_em ?? "").localeCompare(b.chegou_em ?? "");

  const secoes: Secao[] = [
    {
      id: "pendencia",
      titulo: "Pendência de documentos",
      dica: "Parados no pátio até o ajuste. Depois de ajustar, o recebimento confere de novo.",
      itens: linhas.filter((l) => l.status === "chegou" && l.docs_status === "pendencia").sort(prio),
      papeis: ["fiscal", "admin"],
    },
    {
      id: "docs",
      titulo: "Conferir documentos",
      dica: "COA, pedido do XML x ERP, flags obrigatórios e impostos.",
      itens: linhas.filter((l) => l.status === "chegou" && l.docs_status === "pendente").sort(prio),
      papeis: ["operador", "fiscal", "admin"],
    },
    {
      id: "doca",
      titulo: "Documentos OK · aguardando doca",
      dica: "O operador chama o caminhão para a doca na Agenda do dia.",
      itens: linhas.filter((l) => l.status === "chegou" && docsLiberados(l.docs_status)).sort(prio),
      papeis: ["operador", "admin"],
    },
    {
      id: "recebimento",
      titulo: "Em recebimento (na doca)",
      dica: "Descarga e conferência física.",
      itens: linhas.filter((l) => l.status === "em_doca" && !tem(l.id, "fim_conferencia")).sort(prio),
      papeis: ["operador", "admin"],
    },
    {
      id: "pos",
      titulo: "Lançamento, identificação e armazenamento",
      dica: "Depois da conferência: MIGO, endereçamento, etiquetas e guarda dos pallets.",
      itens: linhas
        .filter((l) => ["em_doca", "liberado", "concluido"].includes(l.status) && tem(l.id, "fim_conferencia") && !tem(l.id, "armazenamento"))
        .sort(prio),
      papeis: ["assistente", "operador", "admin"],
    },
  ];
  // Cada papel vê primeiro o que é dele
  const ordenadas = [...secoes].sort((a, b) => Number(b.papeis[0] === papel) - Number(a.papeis[0] === papel));
  const vazio = secoes.every((s) => s.itens.length === 0);

  return (
    <main className="flex flex-col gap-6 p-4 sm:p-8">
      <AutoAtualizar segundos={20} />
      <div className="flex flex-col gap-1">
        <span className="text-sm text-apagado">Do pátio ao armazenamento · últimos 7 dias</span>
        <h1 className="text-3xl font-bold tracking-tight">Recebimento</h1>
      </div>
      <AvisoErro mensagem={erro ?? (error ? "Não foi possível carregar o recebimento." : undefined)} />
      {vazio && (
        <p className="cartao p-6 text-apagado">
          Nenhuma carga em recebimento agora. Quando um caminhão fizer check-in na portaria, ele aparece aqui para a conferência dos documentos.
        </p>
      )}
      {ordenadas.map(
        (s) =>
          s.itens.length > 0 && (
            <section key={s.id} aria-labelledby={`sec-${s.id}`} className="flex flex-col gap-3">
              <div className="flex flex-col gap-0.5 border-b-2 border-ink pb-2">
                <h2 id={`sec-${s.id}`} className="text-lg font-semibold">
                  {s.titulo} · {s.itens.length}
                </h2>
                <p className="text-sm text-apagado">{s.dica}</p>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3">
                {s.itens.map((a) => (
                  <Cartao key={a.id} a={a} feitas={feitasDe(a.id)} secao={s.id} motivo={motivos.get(a.id)} />
                ))}
              </div>
            </section>
          ),
      )}
    </main>
  );
}
