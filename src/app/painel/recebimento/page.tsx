import Link from "next/link";
import { AutoAtualizar } from "@/components/AutoAtualizar";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { ChamarDoca } from "@/components/ChamarDoca";
import { SeloPrioridade } from "@/components/SeloPrioridade";
import { decidirChegadaAntecipada } from "@/app/painel/actions";
import {
  lerCasosAntecipadas,
  nomesDaEquipe,
  podeDecidirAntecipada,
  quandoAgendado,
  type ChegadaAntecipada,
} from "@/lib/antecipadas";
import { hora } from "@/lib/datas";
import { exigirPapel, podeChamarDoca, PAPEIS_RECEBIMENTO, type Papel } from "@/lib/papel";
import { haTempo, lerPatio } from "@/lib/patio";
import { docsLiberados, ETAPA_POR_ID, etapasDisponiveis, quemFaz, type DocsStatus, type EtapaFeita, type EtapaId } from "@/lib/recebimento";
import { createClient } from "@/lib/supabase/server";
import { nomeTransportadora } from "@/lib/tipos";

export const metadata = { title: "Recebimento · AgendaDoca" };

type Props = { searchParams: Promise<{ erro?: string; aviso?: string }> };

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
  /** Cor da barrinha do título da seção */
  cor: string;
  /** Quem trabalha nesta seção (para ordenar e destacar para cada papel) */
  papeis: Papel[];
};

function Cartao({
  a,
  feitas,
  secao,
  motivo,
  docasLivres,
}: {
  a: Linha;
  feitas: Map<EtapaId, EtapaFeita>;
  secao: string;
  motivo?: string | null;
  /** Docas livres para chamar (só na seção aguardando doca, para quem pode chamar) */
  docasLivres?: { id: string; nome: string }[] | null;
}) {
  const notas = (a.notas_fiscais ?? []).map((n) => n.numero).filter(Boolean).join(", ");
  const transportadora = nomeTransportadora(a as never);
  const proximas = etapasDisponiveis(feitas);
  const marco = secao === "docs" || secao === "pendencia" || secao === "doca" ? a.chegou_em : (a.em_doca_em ?? a.chegou_em);
  const tempo =
    secao === "recebimento" && a.em_doca_em ? `na doca ${haTempo(a.em_doca_em)}` : marco ? haTempo(marco) : "";
  const proximoEtapas = proximas.length
    ? proximas
        .slice(0, 2)
        .map((id) => `${ETAPA_POR_ID[id].rotulo} (${quemFaz(ETAPA_POR_ID[id])})`)
        .join(" · ")
    : "Protocolo completo";
  const comFiscal = secao === "docs" || secao === "pendencia";
  const proximoPasso =
    secao === "pendencia"
      ? "Com divergências · aguardar o ajuste e a nova conferência do fiscal"
      : secao === "docs"
        ? "Aguardando conferência fiscal"
        : secao === "doca"
          ? `Documentos ${a.docs_status === "dispensada" ? "dispensados" : "OK"} · chamar para a doca`
          : proximoEtapas;
  const linha2 = [
    (secao === "recebimento" || secao === "pos") && a.docas?.nome ? a.docas.nome : null,
    a.qtd_paletes != null ? `${a.qtd_paletes} paletes` : null,
    notas ? `NF ${notas}` : null,
    secao === "recebimento" || secao === "pos"
      ? proximas.length
        ? `próximo: ${ETAPA_POR_ID[proximas[0]].rotulo.toLowerCase()} (${quemFaz(ETAPA_POR_ID[proximas[0]])})`
        : "protocolo completo"
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const detalhes: [string, string][] = [
    ...(transportadora ? [["Transportadora", transportadora] as [string, string]] : []),
    ...(a.motorista_nome ? [["Motorista", a.motorista_nome] as [string, string]] : []),
    ["Código do agendamento", a.codigo],
    ...(a.docas?.nome && a.status !== "chegou" ? [["Doca", a.docas.nome] as [string, string]] : []),
    ["Próximo passo", proximoPasso],
  ];
  return (
    <details
      className={`group cartao min-w-0 border-l-4 p-4 ${
        secao === "pendencia" ? "border-l-red-700" : a.prioritaria ? "border-l-red-700" : "border-l-marca"
      }`}
    >
      <summary className="flex cursor-pointer flex-col gap-1 list-none [&::-webkit-details-marker]:hidden">
        <span className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="shrink-0 font-mono text-lg font-semibold">{a.placa ?? "—"}</span>
            <span className="min-w-0 truncate font-semibold">{a.fornecedor ?? "Fornecedor a informar"}</span>
            <SeloPrioridade prioritaria={a.prioritaria} />
            {secao === "docs" && (
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">
                Aguardando conferência fiscal
              </span>
            )}
            {secao === "pendencia" && (
              <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-900">Com divergências</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {tempo && <span className="text-sm text-apagado">{tempo}</span>}
            <span aria-hidden="true" className="font-semibold text-aco">
              <span className="group-open:hidden">▾</span>
              <span className="hidden group-open:inline">▴</span>
            </span>
          </span>
        </span>
        {linha2 && <span className="text-sm text-apagado">{linha2}</span>}
        {secao === "pendencia" && motivo && (
          <span className="mt-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
            <b>Pendência:</b> {motivo}
          </span>
        )}
      </summary>
      <div className="mt-3 flex flex-col gap-3 border-t border-linha pt-3">
        <dl className="grid grid-cols-[minmax(0,11rem)_1fr] gap-x-4 gap-y-1 text-sm">
          {detalhes.map(([rotulo, valor]) => (
            <div key={rotulo} className="contents">
              <dt className="text-apagado">{rotulo}</dt>
              <dd className="min-w-0">{valor}</dd>
            </div>
          ))}
        </dl>
        {feitas.size > 0 && (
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
        {comFiscal ? (
          <p className="rounded-lg bg-chao px-3 py-2.5 text-sm font-semibold text-apagado" role="status">
            {secao === "pendencia"
              ? "Com divergências nos documentos. A conferência é feita pelo fiscal, na tela do fiscal."
              : "Aguardando conferência fiscal. A conferência é feita pelo fiscal, na tela do fiscal."}
          </p>
        ) : (
          <>
            {secao === "doca" && docasLivres && (
              <ChamarDoca id={a.id} origem="/painel/recebimento" docasLivres={docasLivres} semDocaTexto="Nenhuma doca livre para descarga agora" />
            )}
            <Link href={`/painel/recebimento/${a.id}`} className="btn-marca min-h-12 self-start px-6 text-base">
              Abrir recebimento →
            </Link>
          </>
        )}
      </div>
    </details>
  );
}

type CasoDecisao = {
  caso: ChegadaAntecipada;
  codigo: string | null;
  fornecedor: string | null;
  qtdPaletes: number | null;
  operacao: string | null;
  registradoPorNome: string | null;
  vagas: number | null;
  novoInicio: string | null;
};

/** Caso de chegada antecipada aguardando a decisão do recebimento. */
function CartaoAntecipada({ c }: { c: CasoDecisao }) {
  const { caso } = c;
  return (
    <article className="cartao flex min-w-0 flex-col gap-3 border-l-4 border-l-amber-500 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-lg font-semibold">{caso.placa ?? "—"}</span>
        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">⏰ Antecipado</span>
      </div>
      <span className="text-sm">
        {c.fornecedor ?? "Fornecedor a informar"}
        {caso.transportadora_nome ? ` · ${caso.transportadora_nome}` : ""}
        {caso.motorista_nome ? ` · ${caso.motorista_nome}` : ""}
      </span>
      <span className="text-sm text-apagado">
        {c.codigo ?? ""}
        {c.qtdPaletes != null ? ` · ${c.qtdPaletes} paletes` : ""}
        {c.operacao ? ` · ${c.operacao === "descarga" ? "entrega" : "retirada"}` : ""}
      </span>
      <span className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
        Agendado para <b>{quandoAgendado(caso.agendado_para)}</b> · chegou hoje às {hora(caso.registrado_em)}
        {c.registradoPorNome ? ` (registrado por ${c.registradoPorNome})` : ""}
        {c.novoInicio ? (
          <>
            {" "}
            · encaixe proposto: <b>hoje às {hora(c.novoInicio)}</b>
          </>
        ) : null}
      </span>
      {c.vagas != null && c.vagas <= 0 && (
        <span className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-900">
          Sem vaga hoje no horário do encaixe. Dá para tentar de novo quando liberar, ou recusar o veículo.
        </span>
      )}
      <div className="flex flex-col gap-2">
        <form action={decidirChegadaAntecipada}>
          <input type="hidden" name="caso" value={caso.id} />
          <input type="hidden" name="decisao" value="encaixar" />
          <input type="hidden" name="origem" value="/painel/recebimento" />
          <BotaoEnviar classe="btn min-h-12 w-full bg-marca text-base text-white" pendente="Encaixando…">
            Encaixar na agenda de hoje
          </BotaoEnviar>
        </form>
        <form action={decidirChegadaAntecipada} className="flex gap-2">
          <input type="hidden" name="caso" value={caso.id} />
          <input type="hidden" name="decisao" value="recusar" />
          <input type="hidden" name="origem" value="/painel/recebimento" />
          <label className="sr-only" htmlFor={`motivo-${caso.id}`}>
            Motivo da recusa (opcional)
          </label>
          <input
            id={`motivo-${caso.id}`}
            name="motivo"
            maxLength={300}
            placeholder="Motivo da recusa (opcional)"
            className="campo min-w-0 flex-1"
          />
          <BotaoEnviar classe="btn min-h-12 border border-red-300 bg-white px-4 text-base text-red-800" pendente="Recusando…">
            Recusar
          </BotaoEnviar>
        </form>
        <span className="text-xs text-apagado">
          Recusar não cancela o agendamento: ele continua valendo para {quandoAgendado(caso.agendado_para)}.
        </span>
      </div>
    </article>
  );
}

export default async function Recebimento({ searchParams }: Props) {
  const { erro, aviso } = await searchParams;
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

  // Chegadas antecipadas aguardando decisão (operador, fiscal e admin decidem)
  const decide = podeDecidirAntecipada(papel);
  const casosPendentes = decide ? (await lerCasosAntecipadas(supabase)).filter((c) => c.status === "aguardando") : [];
  const casosDecisao: CasoDecisao[] = await Promise.all(
    casosPendentes.map(async (caso) => {
      const [{ data: ag }, vagasRes] = await Promise.all([
        supabase
          .from("agendamentos")
          .select("codigo, fornecedor, qtd_paletes, operacao")
          .eq("id", caso.agendamento_id)
          .maybeSingle(),
        supabase.rpc("vagas_encaixe_antecipada", { p_caso: caso.id }),
      ]);
      const v = (Array.isArray(vagasRes.data) ? vagasRes.data[0] : vagasRes.data) as
        | { vagas: number; novo_inicio: string }
        | null
        | undefined;
      return {
        caso,
        codigo: (ag?.codigo as string | undefined) ?? null,
        fornecedor: (ag?.fornecedor as string | undefined) ?? null,
        qtdPaletes: (ag?.qtd_paletes as number | undefined) ?? null,
        operacao: (ag?.operacao as string | undefined) ?? null,
        registradoPorNome: null,
        vagas: vagasRes.error ? null : (v?.vagas ?? null),
        novoInicio: vagasRes.error ? null : (v?.novo_inicio ?? null),
      };
    }),
  );
  const nomes = await nomesDaEquipe(
    supabase,
    casosDecisao.map((c) => c.caso.registrado_por),
  );
  for (const c of casosDecisao) c.registradoPorNome = c.caso.registrado_por ? (nomes.get(c.caso.registrado_por) ?? null) : null;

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

  // Docas livres para o chamar para a doca de quem já foi liberado pelo fiscal
  const chama = podeChamarDoca(papel);
  const patio = chama ? await lerPatio(supabase) : null;

  const feitasDe = (id: string) => etapas.get(id) ?? new Map<EtapaId, EtapaFeita>();
  const tem = (id: string, e: EtapaId) => feitasDe(id).has(e);
  const prio = (a: Linha, b: Linha) =>
    Number(b.prioritaria) - Number(a.prioritaria) || (a.chegou_em ?? "").localeCompare(b.chegou_em ?? "");

  // Separação fiscal × armazém: enquanto o veículo está com o fiscal, ele
  // aparece aqui só como informação ("Aguardando conferência fiscal" /
  // "Com divergências"), sem opção de abrir a conferência — conferir é só
  // na tela do fiscal. Depois da liberação, ganha o chamar para a doca.
  const secoes: Secao[] = [
    {
      id: "pendencia",
      titulo: "Com divergências",
      dica: "Documentos com divergência: parado no pátio até ajustar e o fiscal conferir de novo. Aqui é só acompanhamento.",
      cor: "border-l-red-700",
      itens: linhas.filter((l) => l.status === "chegou" && l.docs_status === "pendencia").sort(prio),
      papeis: ["fiscal", "admin"],
    },
    {
      id: "docs",
      titulo: "Aguardando conferência fiscal",
      dica: "Com o fiscal: nota, pedido e impostos. A conferência é feita na tela do fiscal — aqui é só acompanhamento.",
      cor: "border-l-amber-600",
      itens: linhas.filter((l) => l.status === "chegou" && l.docs_status === "pendente").sort(prio),
      papeis: ["fiscal", "admin"],
    },
    {
      id: "doca",
      titulo: "Documentos OK · aguardando doca",
      dica: "Liberado pelo fiscal: o operador chama o caminhão para a doca.",
      cor: "border-l-marca",
      itens: linhas.filter((l) => l.status === "chegou" && docsLiberados(l.docs_status)).sort(prio),
      papeis: ["operador", "admin"],
    },
    {
      id: "recebimento",
      titulo: "Na doca",
      dica: "Descarga e conferência da carga.",
      cor: "border-l-green-700",
      itens: linhas.filter((l) => l.status === "em_doca" && !tem(l.id, "fim_conferencia")).sort(prio),
      papeis: ["operador", "admin"],
    },
    {
      id: "pos",
      titulo: "Lançamento, identificação e armazenamento",
      dica: "Depois da conferência: lançamento, etiquetas e guarda dos paletes.",
      cor: "border-l-violet-600",
      itens: linhas
        .filter((l) => ["em_doca", "liberado", "concluido"].includes(l.status) && tem(l.id, "fim_conferencia") && !tem(l.id, "armazenamento"))
        .sort(prio),
      papeis: ["assistente", "operador", "admin"],
    },
  ];
  // Cada papel vê primeiro o que é dele
  const ordenadas = [...secoes].sort((a, b) => Number(b.papeis[0] === papel) - Number(a.papeis[0] === papel));
  const vazio = secoes.every((s) => s.itens.length === 0) && casosDecisao.length === 0;
  const contagem = (id: string) => secoes.find((s) => s.id === id)?.itens.length ?? 0;
  const agora: { texto: string; classe: string }[] = [
    ...(casosDecisao.length
      ? [{ texto: `${casosDecisao.length} ${casosDecisao.length === 1 ? "chegada antecipada" : "chegadas antecipadas"}`, classe: "bg-amber-100 text-amber-950" }]
      : []),
    ...(contagem("pendencia") ? [{ texto: `${contagem("pendencia")} com divergências`, classe: "bg-red-50 text-red-800" }] : []),
    ...(contagem("docs") ? [{ texto: `${contagem("docs")} aguardando conferência fiscal`, classe: "bg-amber-50 text-amber-900" }] : []),
    ...(contagem("doca") ? [{ texto: `${contagem("doca")} aguardando doca`, classe: "bg-blue-50 text-blue-900" }] : []),
    ...(contagem("recebimento") ? [{ texto: `${contagem("recebimento")} na doca`, classe: "bg-green-50 text-green-900" }] : []),
    ...(contagem("pos") ? [{ texto: `${contagem("pos")} pós-conferência`, classe: "bg-violet-50 text-violet-900" }] : []),
  ];

  return (
    <main className="flex flex-col gap-6 p-4 sm:p-8">
      <AutoAtualizar segundos={20} />
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight">Recebimento</h1>
        <p className="text-apagado">
          Caminhões que já chegaram: acompanhar a conferência fiscal, chamar para a doca, descarregar e guardar a carga.
          Últimos 7 dias.
        </p>
      </div>
      {agora.length > 0 && (
        <p className="cartao flex flex-wrap items-center gap-2 px-4 py-3">
          <b>Agora:</b>
          {agora.map((c) => (
            <span key={c.texto} className={`rounded-full px-2.5 py-1 text-sm font-bold ${c.classe}`}>
              {c.texto}
            </span>
          ))}
        </p>
      )}
      <AvisoErro mensagem={erro ?? (error ? "Não foi possível carregar o recebimento." : undefined)} />
      {aviso && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-base font-semibold text-green-900">
          {aviso}
        </p>
      )}
      {casosDecisao.length > 0 && (
        <section aria-labelledby="sec-antecipadas" className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5 border-l-4 border-l-amber-500 pl-3">
            <h2 id="sec-antecipadas" className="text-lg font-semibold">
              ⏰ Chegadas antecipadas aguardando decisão · {casosDecisao.length}
            </h2>
            <p className="text-sm text-apagado">
              Veículos agendados para outra data que chegaram hoje. Encaixe na agenda do dia ou recuse — a portaria está
              aguardando a decisão.
            </p>
          </div>
          <div className="flex flex-col gap-3">
            {casosDecisao.map((c) => (
              <CartaoAntecipada key={c.caso.id} c={c} />
            ))}
          </div>
        </section>
      )}
      {vazio && (
        <p className="cartao p-6 text-apagado">
          Nenhuma carga em recebimento agora. Quando um caminhão fizer check-in na portaria, ele aparece aqui aguardando a
          conferência fiscal.
        </p>
      )}
      {ordenadas.map(
        (s) =>
          s.itens.length > 0 && (
            <section key={s.id} aria-labelledby={`sec-${s.id}`} className="flex flex-col gap-3">
              <div className={`flex flex-col gap-0.5 border-l-4 pl-3 ${s.cor}`}>
                <h2 id={`sec-${s.id}`} className="text-lg font-semibold">
                  {s.titulo} · {s.itens.length}
                </h2>
                <p className="text-sm text-apagado">{s.dica}</p>
              </div>
              <div className="flex flex-col gap-3">
                {s.itens.map((a) => (
                  <Cartao
                    key={a.id}
                    a={a}
                    feitas={feitasDe(a.id)}
                    secao={s.id}
                    motivo={motivos.get(a.id)}
                    docasLivres={s.id === "doca" && patio ? patio.livresPara("descarga") : null}
                  />
                ))}
              </div>
            </section>
          ),
      )}
    </main>
  );
}
