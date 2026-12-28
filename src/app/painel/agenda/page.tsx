import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { AutoAtualizar } from "@/components/AutoAtualizar";
import { BotaoStatus } from "@/components/BotaoStatus";
import { ChamarDoca } from "@/components/ChamarDoca";
import { LiberarChegada } from "@/components/LiberarChegada";
import { ResumoNotas } from "@/components/ResumoNotas";
import { SeloPrioridade } from "@/components/SeloPrioridade";
import { StatusPill } from "@/components/StatusPill";
import { createClient } from "@/lib/supabase/server";
import { diaCurto, diaDoISO, diaLongo, diaValido, hojeISO, hora, limitesDoDia } from "@/lib/datas";
import { barrarPortaria, podeChamarDoca, podeDecidir } from "@/lib/papel";
import { aguardaDocs, haTempo, lerPatio, type Patio } from "@/lib/patio";
import { tempoRestanteEstadia, textoTempoEstadia } from "@/lib/estadia";
import { docaAtende, duracaoTexto, nomeTransportadora, PROXIMO_PASSO, SELECT_AGENDAMENTO, type Agendamento, type Doca, type Operacao } from "@/lib/tipos";
import { CalendarioMes, somarMeses, type ContagemDia } from "./CalendarioMes";

type Props = { searchParams: Promise<{ dia?: string; mes?: string; erro?: string }> };

export const metadata = { title: "Agenda do dia · AgendaDoca" };

const ATIVOS = ["solicitado", "confirmado", "chegou", "em_doca"];

type BloqueioDia = { doca_id: string | null; inicio: string; fim: string; motivo: string | null };

/** Maior número de caminhões da operação ao mesmo tempo dentro de [ini, fim). */
function pico(lista: Agendamento[], operacao: Operacao, ini: number, fim: number): number {
  const daOp = lista.filter((a) => a.operacao === operacao && ATIVOS.includes(a.status));
  const pontos = [ini, ...daOp.map((a) => new Date(a.inicio).getTime()).filter((t) => t > ini && t < fim)];
  let max = 0;
  for (const t of pontos) {
    const n = daOp.filter((a) => new Date(a.inicio).getTime() <= t && new Date(a.fim).getTime() > t).length;
    max = Math.max(max, n);
  }
  return max;
}

function Cartao({
  a,
  origem,
  agora,
  decide,
  patio,
  limiteMin,
}: {
  a: Agendamento;
  origem: string;
  agora: number;
  decide: boolean;
  patio: Patio | null;
  limiteMin: number;
}) {
  const atrasado = a.status === "confirmado" && new Date(a.inicio).getTime() < agora;
  const estadia =
    (a.status === "chegou" || a.status === "em_doca") && a.chegou_em
      ? tempoRestanteEstadia(a.chegou_em, limiteMin, agora)
      : null;
  const seloEstadia = estadia
    ? estadia.excedido
      ? "bg-red-100 text-red-900"
      : estadia.restanteMin <= 60
        ? "bg-amber-100 text-amber-950"
        : "bg-green-100 text-green-900"
    : "";
  const passo = PROXIMO_PASSO[a.status];
  const encerrado = a.status === "concluido" || a.status === "no_show";
  const minutos = Math.round((new Date(a.fim).getTime() - new Date(a.inicio).getTime()) / 60000);
  return (
    <article
      className={`cartao flex min-w-0 flex-col gap-2 p-4 ${atrasado ? "border-2 border-red-700" : ""} ${
        encerrado ? "opacity-70" : ""
      } ${a.status === "solicitado" ? "border-dashed border-amber-600" : ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-sm text-apagado">
          {hora(a.inicio)}–{hora(a.fim)} · {a.codigo}
        </span>
        <span className="flex flex-wrap justify-end gap-1">
          <SeloPrioridade prioritaria={a.prioritaria} />
          <StatusPill status={a.status} atrasado={atrasado} />
        </span>
      </div>
      <div className="font-semibold">{nomeTransportadora(a) ?? "Transportadora a informar"}</div>
      <div className="text-sm text-[#3E4C55]">
        {a.operacao === "descarga" ? "Descarga" : "Carga"}
        {a.fornecedor ? ` · ${a.fornecedor}` : ""}
        {a.qtd_paletes != null ? ` · ${a.qtd_paletes} paletes` : ""}
        {` · ${duracaoTexto(minutos)}`}
      </div>
      <ResumoNotas notas={a.notas_fiscais} compacto />
      {(a.placa || a.docas?.nome) && (
        <div className="text-sm text-apagado">
          {a.placa && <span className="font-mono">{a.placa}</span>}
          {a.motorista_nome ? ` · ${a.motorista_nome}` : ""}
          {a.docas?.nome && (a.status === "em_doca" || a.status === "liberado" || encerrado) ? (
            <span className="font-semibold text-ink"> · {a.docas.nome}</span>
          ) : null}
        </div>
      )}
      {estadia && (
        <span className={`inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${seloEstadia}`}>
          ◷ Estadia · {textoTempoEstadia(a.chegou_em, limiteMin, agora)}
        </span>
      )}
      {a.status === "solicitado" && decide && (
        <Link href="/painel/solicitacoes" className="btn-claro mt-1 w-full">
          Analisar solicitação
        </Link>
      )}
      {a.status === "chegou" &&
        (patio ? (
          <div className="mt-1">
            {a.precisa_liberacao ? (
              <LiberarChegada id={a.id} origem={origem} />
            ) : (
              <ChamarDoca id={a.id} origem={origem} docasLivres={patio.livresPara(a.operacao)} aguardaDocs={aguardaDocs(patio, a)} linkDocs={`/painel/recebimento/${a.id}`} />
            )}
          </div>
        ) : (
          <p className="mt-1 text-sm font-semibold text-apagado">No pátio · aguardando chamada para a doca</p>
        ))}
      {passo && patio && (
        <div className="mt-1">
          <BotaoStatus id={a.id} status={passo.status} rotulo={passo.rotulo} origem={origem} />
        </div>
      )}
      {patio && a.operacao === "descarga" && (a.status === "em_doca" || a.status === "liberado" || a.status === "concluido") && (
        <Link href={`/painel/ocorrencias/nova?agendamento=${a.id}`} className="mt-1 text-sm font-semibold text-red-800 underline underline-offset-2">
          Registrar ocorrência (falta, sobra, avaria…)
        </Link>
      )}
      {atrasado && decide && (
        <BotaoStatus
          id={a.id}
          status="no_show"
          rotulo="Marcar não compareceu"
          origem={origem}
          classe="btn mt-1 w-full border border-red-700 bg-white text-red-800 hover:bg-red-50"
        />
      )}
    </article>
  );
}

/** Uma doca agora: livre, ocupada (por quem e há quanto tempo) ou bloqueada. */
function CartaoDoca({ doca, patio, origem, chama }: { doca: Doca; patio: Patio; origem: string; chama: boolean }) {
  const sit = patio.situacao.get(doca.id) ?? { tipo: "livre" as const };
  const operacao = { recebimento: "Recebimento", expedicao: "Expedição", ambas: "Ambas" }[doca.operacao];

  if (sit.tipo === "ocupada") {
    const a = sit.agendamento;
    const passou = new Date(a.fim).getTime() < Date.now();
    const outras = patio.livresPara(a.operacao).filter((d) => d.id !== doca.id);
    const nome = nomeTransportadora(a) ?? a.fornecedor ?? "—";
    // Compacta, no mesmo tamanho das livres: "Doca · Ocupada" e quem está
    // nela, com a seta para expandir. Placa, tempo e ações aparecem ao
    // expandir — assim uma doca ocupada não estica a fileira inteira.
    return (
      <details className="group cartao min-h-[104px] min-w-0 border-l-4 border-l-marca px-3.5 py-3 sm:open:col-span-2">
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
          <span className="flex flex-col gap-0.5 group-open:hidden">
            <span className="flex items-baseline gap-2">
              <span className="font-semibold">{doca.nome}</span>
              <span className="text-sm font-semibold text-aco">· Ocupada</span>
            </span>
            <span className="flex items-baseline gap-1.5 text-sm">
              <span className="min-w-0 truncate" title={nome}>
                {nome}
              </span>
              <span aria-hidden="true" className="shrink-0 font-semibold text-aco">
                ▾
              </span>
            </span>
          </span>
          <span className="hidden items-baseline justify-between gap-2 group-open:flex">
            <span className="flex items-baseline gap-2">
              <span className="font-semibold">{doca.nome}</span>
              <span className="text-sm font-semibold text-aco">Ocupada</span>
            </span>
            <span className="text-sm font-semibold text-aco">Recolher ▴</span>
          </span>
        </summary>
        <div className="flex flex-col gap-2 pt-2">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-lg font-semibold">{a.placa ?? "—"}</span>
            <SeloPrioridade prioritaria={a.prioritaria} />
          </span>
          <span className="text-sm">
            {nomeTransportadora(a) ?? "—"} · {a.operacao === "descarga" ? "descarga" : "carga"}
          </span>
          <span className={`text-sm ${passou ? "font-semibold text-red-800" : "text-apagado"}`}>
            {sit.desde ? `Na doca ${haTempo(sit.desde)}` : "Na doca"} · previsto até {hora(a.fim)}
          </span>
          <BotaoStatus id={a.id} status="liberado" rotulo="Finalizar e liberar doca" origem={origem} classe="btn-marca w-full sm:w-fit" />
          {chama && outras.length > 0 && (
            <details>
              <summary className="cursor-pointer py-1 text-sm text-apagado">▸ Trocar de doca</summary>
              <div className="pt-2">
                <ChamarDoca id={a.id} origem={origem} docasLivres={outras} modo="trocar" />
              </div>
            </details>
          )}
        </div>
      </details>
    );
  }

  if (sit.tipo === "bloqueada") {
    return (
      <article
        className="flex min-h-[104px] min-w-0 flex-col gap-0.5 rounded-xl border border-linha px-3.5 py-3"
        style={{ backgroundImage: "repeating-linear-gradient(45deg, #F8FAFC 0 8px, #E8EEF6 8px 16px)" }}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-apagado">{doca.nome}</h3>
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-slate-400" />
        </div>
        <span className="truncate text-sm text-apagado" title={sit.motivo ?? undefined}>
          Bloqueada{sit.motivo ? ` · ${sit.motivo}` : ""}
        </span>
      </article>
    );
  }

  return (
    <article className="flex min-h-[104px] min-w-0 flex-col gap-0.5 rounded-xl border border-linha bg-white px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{doca.nome}</h3>
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-green-600" />
      </div>
      <span className="truncate text-sm text-apagado">{operacao} · Livre</span>
    </article>
  );
}

export default async function Agenda({ searchParams }: Props) {
  const params = await searchParams;
  const hoje = hojeISO();
  const dia = diaValido(params.dia) ? params.dia : hoje;
  const ehHoje = dia === hoje;
  const { de, ate } = limitesDoDia(dia);
  const origem = `/painel/agenda?dia=${dia}`;
  // Mês mostrado no calendário (pode navegar sem trocar o dia aberto)
  const mes = params.mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.mes) ? params.mes : dia.slice(0, 7);
  const diaSemana = new Date(`${dia}T12:00:00Z`).getUTCDay();

  const supabase = await createClient();
  // Tudo que não depende de outra consulta vai junto, em paralelo — inclusive
  // a conferência do papel, que antes esperava sozinha antes de buscar qualquer
  // dado. Trocar de dia/mês recarrega esta página; cada ida ao banco em série
  // era tempo de tela parada. Quem não pode ficar na tela continua barrado
  // (redirect) e o banco só entrega dados da própria empresa (RLS).
  const [
    papel,
    { data: lista, error },
    { data: doMes },
    { data: unidadeData },
    { data: janelaData },
    { data: avulsasData },
  ] = await Promise.all([
    barrarPortaria(),
    supabase
      .from("agendamentos")
      .select(SELECT_AGENDAMENTO)
      .gte("inicio", de)
      .lt("inicio", ate)
      .not("status", "in", "(recusado,cancelado)")
      .order("inicio"),
    supabase
      .from("agendamentos")
      .select("inicio, status")
      .gte("inicio", `${mes}-01T00:00:00-03:00`)
      .lt("inicio", `${somarMeses(mes, 1)}-01T00:00:00-03:00`)
      .not("status", "in", "(recusado,cancelado)")
      .limit(5000),
    supabase
      .from("unidades")
      .select("id, capacidade_descarga, capacidade_carga, limite_espera_min, conferencia_documental")
      .order("criado_em")
      .limit(1)
      .maybeSingle(),
    supabase.from("janelas_unidade").select("hora_inicio, hora_fim").eq("dia_semana", diaSemana).limit(1).maybeSingle(),
    // Quem entrou sem agendamento e ainda está dentro (só no dia de hoje)
    ehHoje
      ? supabase
          .from("entradas")
          .select("id, tipo, placa, pessoa_nome, empresa_origem, entrada_em, setor")
          .is("saida_em", null)
          .order("entrada_em")
      : Promise.resolve({ data: [] }),
  ]);
  const decide = podeDecidir(papel);
  const chama = podeChamarDoca(papel);
  // Ocorrências aguardando o planejador: só admin e planejador veem esse alerta.
  const veOcorrencias = papel === "admin" || papel === "planejador";

  const avulsas = (avulsasData ?? []) as unknown as {
    id: string;
    tipo: "veiculo_sem_agendamento" | "outra_entrega";
    placa: string | null;
    pessoa_nome: string;
    empresa_origem: string | null;
    entrada_em: string;
    setor: string;
  }[];

  // Segunda rodada, também em paralelo: o pátio e os bloqueios do dia dependem
  // da unidade; as ocorrências dependem do papel. A unidade já buscada é
  // passada ao lerPatio para ele não buscar a mesma unidade de novo em série.
  const unidadeId = (unidadeData as { id?: string } | null)?.id;
  const [patio, { data: bloqueiosData }, { count: ocorrenciasPendentes }] = await Promise.all([
    lerPatio(supabase, unidadeData as { id: string; conferencia_documental: boolean | null } | null),
    unidadeId
      ? supabase
          .from("bloqueios")
          .select("doca_id, inicio, fim, motivo")
          .eq("unidade_id", unidadeId)
          .lt("inicio", ate)
          .gt("fim", de)
          .order("inicio")
      : Promise.resolve({ data: [] }),
    // Ocorrências esperando o planejador (só hoje, e só para admin/planejador)
    ehHoje && veOcorrencias
      ? supabase.from("ocorrencias").select("id", { count: "exact", head: true }).eq("status", "pendente")
      : Promise.resolve({ count: 0 }),
  ]);
  const bloqueiosDia = (bloqueiosData ?? []) as BloqueioDia[];
  const bloqueioUnidade = bloqueiosDia.find((b) => b.doca_id === null) ?? null;

  // Quantos agendamentos (e quantos aguardando aprovação) há em cada dia do mês
  const contagem: Record<string, ContagemDia> = {};
  for (const a of (doMes ?? []) as { inicio: string; status: string }[]) {
    const d = diaDoISO(a.inicio);
    contagem[d] ??= { total: 0, pendentes: 0 };
    contagem[d].total++;
    if (a.status === "solicitado") contagem[d].pendentes++;
  }

  const agendamentos = (lista ?? []) as unknown as Agendamento[];
  const agora = Date.now();
  const atrasado = (a: Agendamento) => a.status === "confirmado" && new Date(a.inicio).getTime() < agora;
  const contar = (f: (a: Agendamento) => boolean) => agendamentos.filter(f).length;

  // Capacidade por operação: configurada pelo admin, nunca acima do nº de docas ativas que atendem
  const unidade = unidadeData as { capacidade_descarga: number | null; capacidade_carga: number | null; limite_espera_min: number | null } | null;
  // Limite de espera no pátio (Lei 11.442/2007, art. 11 §5º: 5 h); padrão 300 min.
  const limiteMin = unidade?.limite_espera_min ?? 300;
  const docasOp = (op: Operacao) => patio.docas.filter((d) => docaAtende(d, op)).length;
  const capacidade = {
    descarga: Math.min(unidade?.capacidade_descarga ?? docasOp("descarga"), docasOp("descarga")),
    carga: Math.min(unidade?.capacidade_carga ?? docasOp("carga"), docasOp("carga")),
  };

  // Horas da linha do tempo: o horário do dia (configurado) mais qualquer hora com agendamento
  const janela = janelaData as { hora_inicio: string; hora_fim: string } | null;
  const horas = new Set<number>();
  if (janela) {
    const ini = Number(janela.hora_inicio.slice(0, 2));
    const fim = Number(janela.hora_fim.slice(0, 2)) + (janela.hora_fim.slice(3, 5) === "00" ? 0 : 1);
    for (let h = ini; h < fim; h++) horas.add(h);
  }
  for (const a of agendamentos) horas.add(Number(hora(a.inicio).slice(0, 2)));
  const linhas = [...horas].sort((x, y) => x - y);

  const livresAgora = patio.docas.filter((d) => patio.situacao.get(d.id)?.tipo === "livre").length;

  // Resumo do dia em uma frase, para a pessoa entender a tela sem ler todos os cartões.
  const partesResumo = [
    { valor: contar((a) => a.status === "solicitado"), texto: "aguardando aprovação", destaque: false },
    { valor: contar((a) => a.status === "chegou"), texto: "no pátio", destaque: false },
    { valor: contar((a) => a.status === "em_doca"), texto: "na doca", destaque: false },
    { valor: contar((a) => a.status === "liberado"), texto: "aguardando saída", destaque: false },
    { valor: contar(atrasado), texto: "atrasado(s)", destaque: true },
    { valor: contar((a) => a.status === "concluido"), texto: "concluído(s)", destaque: false },
  ].filter((p) => p.valor > 0);
  const textoBloqueioUnidade = bloqueioUnidade
    ? `Unidade bloqueada${bloqueioUnidade.motivo ? ` (${bloqueioUnidade.motivo})` : ""} até ${diaCurto(diaDoISO(bloqueioUnidade.fim))} às ${hora(bloqueioUnidade.fim)}.`
    : null;
  const resumoVazio =
    agendamentos.length === 0
      ? textoBloqueioUnidade
        ? `Nenhum agendamento neste dia. ${textoBloqueioUnidade}`
        : "Nenhum agendamento neste dia. Quando houver pedidos, eles aparecem aqui e na linha do tempo abaixo."
      : null;

  // Só cartões com algo acontecendo: zero repetido só compete com a grade.
  const kpis = [
    { rotulo: "Agendados", valor: agendamentos.length, classe: "" },
    { rotulo: "Aguardando aprovação", valor: contar((a) => a.status === "solicitado"), classe: "text-amber-800" },
    { rotulo: "No pátio", valor: contar((a) => a.status === "chegou"), classe: "text-purple-800" },
    { rotulo: "Na doca", valor: contar((a) => a.status === "em_doca"), classe: "text-aco" },
    { rotulo: "Aguardando saída", valor: contar((a) => a.status === "liberado"), classe: "text-teal-800" },
    { rotulo: "Atrasados", valor: contar(atrasado), classe: "text-red-800" },
    { rotulo: "Concluídos", valor: contar((a) => a.status === "concluido"), classe: "text-green-800" },
    ...(ehHoje ? [{ rotulo: "Docas livres agora", valor: livresAgora, classe: "text-green-800" }] : []),
  ].filter((k) => k.valor > 0);

  // "Atenção hoje": só o que pede ação de quem abre a agenda, com link para
  // onde resolve. Sem nenhum item, nada é renderizado (espaço em branco).
  const ativosDia = agendamentos.filter((a) => ATIVOS.includes(a.status));
  const nomeDe = (a: Agendamento) => nomeTransportadora(a) ?? a.fornecedor ?? a.codigo;
  const detalhe = (lista: Agendamento[]) =>
    lista.length ? `${nomeDe(lista[0])} · ${hora(lista[0].inicio)}${lista.length > 1 ? ` e mais ${lista.length - 1}` : ""}` : "";
  const semLiberacao = ehHoje ? ativosDia.filter((a) => a.status === "chegou" && a.precisa_liberacao) : [];
  const atrasados = ehHoje ? agendamentos.filter(atrasado) : [];
  const estadiaCritica = ehHoje
    ? ativosDia.filter(
        (a) =>
          (a.status === "chegou" || a.status === "em_doca") &&
          a.chegou_em &&
          tempoRestanteEstadia(a.chegou_em, limiteMin, agora).restanteMin <= 60,
      )
    : [];
  const docsProblema = ativosDia.filter(
    (a) => a.docs_status === "pendencia" || a.notas_fiscais.some((n) => (n.alertas?.length ?? 0) > 0),
  );
  const aguardandoAprovacao = agendamentos.filter((a) => a.status === "solicitado");
  const prioritarios = ativosDia.filter((a) => a.prioritaria);
  const docasBloqueadasDia = new Set(bloqueiosDia.map((b) => b.doca_id).filter((id): id is string => !!id)).size;

  const alertas: { titulo: string; detalhe: string; href: string; ponto: string }[] = [
    ...(semLiberacao.length
      ? [{ titulo: `${semLiberacao.length} chegou sem agendamento aprovado`, detalhe: detalhe(semLiberacao), href: "#fila", ponto: "bg-red-600" }]
      : []),
    ...(atrasados.length
      ? [{ titulo: `${atrasados.length} ${atrasados.length === 1 ? "horário atrasado" : "horários atrasados"} (não chegou)`, detalhe: detalhe(atrasados), href: "#linha-do-tempo", ponto: "bg-red-600" }]
      : []),
    ...(estadiaCritica.length
      ? [{ titulo: `${estadiaCritica.length} perto do limite de estadia (${duracaoTexto(limiteMin)})`, detalhe: detalhe(estadiaCritica), href: "#docas-agora", ponto: "bg-red-600" }]
      : []),
    ...(docsProblema.length
      ? [
          {
            titulo: `${docsProblema.length} com pendência de documentos / alerta na NF`,
            detalhe: detalhe(docsProblema),
            href: docsProblema.length === 1 ? `/painel/recebimento/${docsProblema[0].id}` : "/painel/recebimento",
            ponto: "bg-amber-500",
          },
        ]
      : []),
    ...(ocorrenciasPendentes && veOcorrencias
      ? [{ titulo: `${ocorrenciasPendentes} ${ocorrenciasPendentes === 1 ? "ocorrência aguardando" : "ocorrências aguardando"} o planejador`, detalhe: "Falta, sobra, avaria e outras divergências", href: "/painel/ocorrencias", ponto: "bg-amber-500" }]
      : []),
    ...(aguardandoAprovacao.length && decide
      ? [{ titulo: `${aguardandoAprovacao.length} aguardando aprovação`, detalhe: detalhe(aguardandoAprovacao), href: "/painel/solicitacoes", ponto: "bg-amber-500" }]
      : []),
    ...(prioritarios.length
      ? [{ titulo: `${prioritarios.length} ${prioritarios.length === 1 ? "carga prioritária" : "cargas prioritárias"} neste dia`, detalhe: detalhe(prioritarios), href: "#linha-do-tempo", ponto: "bg-marca" }]
      : []),
    ...(docasBloqueadasDia > 0
      ? [
          {
            titulo: `${docasBloqueadasDia} ${docasBloqueadasDia === 1 ? "doca bloqueada" : "docas bloqueadas"} neste dia`,
            detalhe: (() => {
              const b = bloqueiosDia.find((x) => x.doca_id);
              const nome = patio.docas.find((d) => d.id === b?.doca_id)?.nome;
              return [nome, b?.motivo].filter(Boolean).join(" · ");
            })(),
            href: ehHoje ? "#docas-agora" : "#linha-do-tempo",
            ponto: "bg-slate-400",
          },
        ]
      : []),
  ];

  return (
    <main className="flex flex-col gap-5 p-4 sm:p-8">
      {ehHoje && <AutoAtualizar segundos={30} />}
      <div className="flex flex-col gap-1">
        <span className="text-sm text-apagado">{ehHoje ? "Hoje" : "Outro dia"}</span>
        <h1 className="text-3xl font-bold tracking-tight">{diaLongo(dia)}</h1>
        {params.erro || error ? (
          <div className="mt-2">
            <AvisoErro mensagem={params.erro ?? "Não foi possível carregar a agenda."} />
          </div>
        ) : (
          <p role="status" className="text-[15px] text-apagado">
            {resumoVazio ?? (
              <>
                {agendamentos.length} {agendamentos.length === 1 ? "agendamento" : "agendamentos"} neste dia
                {partesResumo.map((parte) => (
                  <span key={parte.texto}>
                    {" · "}
                    <span className={parte.destaque ? "font-semibold text-red-700" : undefined}>
                      {parte.valor} {parte.texto}
                    </span>
                  </span>
                ))}
                {textoBloqueioUnidade && <span className="font-semibold text-amber-800"> · {textoBloqueioUnidade}</span>}
              </>
            )}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <CalendarioMes mes={mes} diaSelecionado={dia} hoje={hoje} contagem={contagem} />
        {(kpis.length > 0 || alertas.length > 0) && (
          <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-3">
            {kpis.length > 0 && (
              <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-linha bg-white md:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
                {kpis.map((k) => (
                  <div key={k.rotulo} className="-ml-px -mt-px flex flex-col gap-0.5 border-l border-t border-linha bg-white px-5 py-4">
                    <span className={`font-mono text-3xl font-bold leading-none ${k.classe}`}>{k.valor}</span>
                    <span className="text-sm text-apagado">{k.rotulo}</span>
                  </div>
                ))}
              </div>
            )}
            {alertas.length > 0 && (
              <section aria-labelledby="atencao-hoje" className="cartao overflow-hidden">
                <h2 id="atencao-hoje" className="px-5 pb-1 pt-4 text-base font-semibold">
                  Atenção {ehHoje ? "hoje" : "neste dia"}
                </h2>
                <ul className="divide-y divide-linha/70">
                  {alertas.map((alerta) => (
                    <li key={alerta.titulo}>
                      <Link
                        href={alerta.href}
                        className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-5 py-2.5 hover:bg-chao/70"
                      >
                        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${alerta.ponto}`} />
                        <span className="min-w-0 flex-1 font-medium">{alerta.titulo}</span>
                        {alerta.detalhe && <span className="text-sm text-apagado">{alerta.detalhe}</span>}
                        <span aria-hidden="true" className="text-apagado">
                          ›
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>

      {ehHoje && (
        <section aria-labelledby="docas-agora" className="flex flex-col gap-3">
          <h2 id="docas-agora" className="text-lg font-semibold">
            Docas agora
          </h2>
          {patio.docas.length === 0 ? (
            <p className="text-sm text-apagado">Nenhuma doca ativa cadastrada.</p>
          ) : (
            <div className="grid grid-cols-2 items-start gap-2.5 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
              {patio.docas.map((d) => (
                <CartaoDoca key={d.id} doca={d} patio={patio} origem={origem} chama={chama} />
              ))}
            </div>
          )}
        </section>
      )}

      {ehHoje && patio.fila.length > 0 && (
        <section aria-labelledby="fila" className="flex flex-col gap-3">
          <h2 id="fila" className="text-lg font-semibold">
            Fila do pátio · {patio.fila.length} {patio.fila.length === 1 ? "caminhão" : "caminhões"}
          </h2>
          <div className="flex flex-col gap-2.5">
            {patio.fila.map(({ agendamento: a, chegada }) => (
              <article
                key={a.id}
                className="cartao flex min-w-0 flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4"
              >
                <span className="flex min-w-[120px] flex-wrap items-center gap-2">
                  <span className="font-mono text-xl font-semibold">{a.placa ?? "—"}</span>
                  <SeloPrioridade prioritaria={a.prioritaria} />
                </span>
                <span className="flex min-w-[220px] flex-1 flex-col gap-0.5">
                  <span className="text-[15px]">
                    {nomeTransportadora(a) ?? "—"} · {a.operacao === "descarga" ? "descarga" : "carga"} · agendado{" "}
                    {hora(a.inicio)}
                  </span>
                  <span className="text-sm text-apagado">{chegada ? `chegou ${haTempo(chegada)}` : "no pátio"}</span>
                </span>
                <span className="ml-auto w-full max-w-xl flex-[1_1_320px]">
                  {chama && a.precisa_liberacao ? (
                    <LiberarChegada id={a.id} origem={origem} />
                  ) : chama ? (
                    <ChamarDoca
                      id={a.id}
                      origem={origem}
                      docasLivres={patio.livresPara(a.operacao)}
                      aguardaDocs={aguardaDocs(patio, a)}
                      linkDocs={`/painel/recebimento/${a.id}`}
                      semDocaTexto={`Nenhuma doca livre para ${a.operacao === "descarga" ? "descarga" : "carregamento"} agora`}
                    />
                  ) : (
                    <p className="text-right text-sm font-semibold text-apagado">
                      Aguardando o operador chamar para a doca
                    </p>
                  )}
                </span>
              </article>
            ))}
          </div>
        </section>
      )}

      {ehHoje && avulsas.length > 0 && (
        <section aria-labelledby="avulsas" className="flex flex-col gap-3">
          <h2 id="avulsas" className="text-lg font-semibold">
            Dentro sem agendamento · {avulsas.length}
          </h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
            {avulsas.map((e) => (
              <article key={e.id} className="cartao flex min-w-0 flex-col gap-1 border-l-4 border-l-purple-600 p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-mono text-lg font-semibold">
                    {e.placa ?? (e.tipo === "outra_entrega" ? "Entrega" : "—")}
                  </span>
                  <span className="text-xs text-apagado">entrou {haTempo(e.entrada_em)}</span>
                </div>
                <span className="text-sm">
                  {e.pessoa_nome}
                  {e.empresa_origem ? ` · ${e.empresa_origem}` : ""}
                </span>
                <span className="text-sm text-apagado">
                  {e.tipo === "outra_entrega" ? "Outra entrega" : "Veículo sem agendamento"} · para{" "}
                  <b className="text-ink">{e.setor}</b>
                </span>
              </article>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="linha-do-tempo" className="flex flex-col gap-3">
        <h2 id="linha-do-tempo" className="text-lg font-semibold">
          Agendamentos por horário
        </h2>
        {linhas.length === 0 && (
          <p className="text-sm text-apagado">
            {bloqueioUnidade
              ? "Sem horários neste dia por causa do bloqueio da unidade."
              : "Sem horário de funcionamento configurado para este dia."}
          </p>
        )}
        {linhas.map((h) => {
          const ini = new Date(`${dia}T${String(h).padStart(2, "0")}:00:00-03:00`).getTime();
          const fim = ini + 3600_000;
          const daHora = agendamentos.filter((a) => Number(hora(a.inicio).slice(0, 2)) === h);
          const ocup = { descarga: pico(agendamentos, "descarga", ini, fim), carga: pico(agendamentos, "carga", ini, fim) };
          const bloqueiosHora = bloqueiosDia.filter(
            (b) => new Date(b.inicio).getTime() < fim && new Date(b.fim).getTime() > ini,
          );
          const bloqueioUnidadeHora = bloqueiosHora.find((b) => b.doca_id === null) ?? null;
          const docasBloqueadasHora = new Set(bloqueiosHora.map((b) => b.doca_id).filter((id): id is string => !!id));
          const capacidadeHora = (op: Operacao) => {
            if (bloqueioUnidadeHora) return 0;
            const bloqueadasDaOp = patio.docas.filter((d) => docasBloqueadasHora.has(d.id) && docaAtende(d, op)).length;
            return Math.max(0, Math.min(capacidade[op], docasOp(op) - bloqueadasDaOp));
          };
          const todasBloqueadas = patio.docas.length > 0 && docasBloqueadasHora.size >= patio.docas.length;
          const textoHoraVazia = bloqueioUnidadeHora
            ? `Bloqueado${bloqueioUnidadeHora.motivo ? ` — ${bloqueioUnidadeHora.motivo}` : " — unidade inteira"}`
            : todasBloqueadas
              ? "Bloqueado — todas as docas"
              : docasBloqueadasHora.size > 0
                ? `Livre · ${docasBloqueadasHora.size} ${docasBloqueadasHora.size === 1 ? "doca bloqueada" : "docas bloqueadas"} nesta hora`
                : "Livre";
          return (
            <div key={h} className="grid grid-cols-1 gap-3 border-b border-[#ECEEEA] pb-3 sm:grid-cols-[110px_1fr]">
              <div className="flex flex-row items-baseline gap-3 sm:flex-col sm:gap-1">
                <span className="font-mono text-lg font-semibold">{String(h).padStart(2, "0")}:00</span>
                {(["descarga", "carga"] as const)
                  .filter((op) => capacidadeHora(op) > 0)
                  .map((op) => {
                    const cheio = ocup[op] >= capacidadeHora(op);
                    return (
                      <span
                        key={op}
                        title={`Pico de ${op === "descarga" ? "descargas" : "carregamentos"} ao mesmo tempo nesta hora`}
                        className={`text-xs ${cheio ? "font-semibold text-red-800" : "text-apagado"}`}
                      >
                        {op === "descarga" ? "Descarga" : "Carga"} {ocup[op]}/{capacidadeHora(op)}
                      </span>
                    );
                  })}
                {bloqueioUnidadeHora ? (
                  <span className="text-xs font-semibold text-amber-800">Unidade bloqueada</span>
                ) : docasBloqueadasHora.size > 0 ? (
                  <span className="text-xs font-semibold text-amber-800">
                    {docasBloqueadasHora.size} {docasBloqueadasHora.size === 1 ? "doca bloqueada" : "docas bloqueadas"}
                  </span>
                ) : null}
              </div>
              {daHora.length === 0 ? (
                <p className={`self-center text-sm ${bloqueioUnidadeHora || todasBloqueadas ? "font-semibold text-amber-800" : "text-apagado"}`}>
                  {textoHoraVazia}
                </p>
              ) : (
                <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
                  {daHora.map((a) => (
                    <Cartao
                      key={a.id}
                      a={a}
                      origem={origem}
                      agora={agora}
                      decide={decide}
                      patio={chama ? patio : null}
                      limiteMin={limiteMin}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </section>
    </main>
  );
}
