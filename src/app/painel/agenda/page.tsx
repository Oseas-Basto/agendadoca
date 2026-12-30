import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { AutoAtualizar } from "@/components/AutoAtualizar";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { BotaoStatus } from "@/components/BotaoStatus";
import { ChamarDoca } from "@/components/ChamarDoca";
import { LiberarChegada } from "@/components/LiberarChegada";
import { ResumoNotas } from "@/components/ResumoNotas";
import { SeloPrioridade } from "@/components/SeloPrioridade";
import { StatusPill } from "@/components/StatusPill";
import { createClient } from "@/lib/supabase/server";
import { diaCurto, diaDoISO, diaLongo, diaValido, hojeISO, hora, limitesDoDia } from "@/lib/datas";
import { exigirPapel, PAPEIS_AGENDA, podeChamarDoca, podeDecidir, type Papel } from "@/lib/papel";
import { aguardaDocs, haTempo, lerPatio, type Patio } from "@/lib/patio";
import {
  ETAPA_POR_ID,
  etapasDisponiveis,
  ITENS_PADRAO_CONFERENCIA,
  type DocsStatus,
  type EtapaFeita,
  type EtapaId,
  type ItemConferencia,
} from "@/lib/recebimento";
import { tempoRestanteEstadia, textoTempoEstadia } from "@/lib/estadia";
import { duracaoTexto, nomeTransportadora, PROXIMO_PASSO, SELECT_AGENDAMENTO, SELECT_NOTAS, type Agendamento, type NotaFiscal } from "@/lib/tipos";
import { conferirDocumentos, dispensarDocumentos } from "../recebimento/actions";
import { CalendarioMes, somarMeses, type ContagemDia } from "./CalendarioMes";

type Props = { searchParams: Promise<{ dia?: string; mes?: string; erro?: string; aviso?: string }> };

export const metadata = { title: "Agenda do dia · AgendaDoca" };

const ATIVOS = ["solicitado", "confirmado", "chegou", "em_doca"];

type BloqueioDia = { doca_id: string | null; inicio: string; fim: string; motivo: string | null };

/** Carga que já passou pela portaria e está no fluxo (descarga ou carga). */
type Fluxo = {
  id: string;
  codigo: string;
  unidade_id: string;
  status: "chegou" | "em_doca" | "liberado" | "concluido";
  operacao: "descarga" | "carga";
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
  notas_fiscais: NotaFiscal[] | null;
};

type EtapaAtual = {
  id: string;
  rotulo: string;
  classe: string;
  bola: string;
  desde: string | null;
  /** Papéis donos da etapa (só eles têm botão; status é para todos) */
  donos: Papel[];
  proximoClique: string;
};

/** Onde a carga está agora, com quem está a bola e qual é o próximo clique. */
function etapaAtual(a: Fluxo, feitas: Map<EtapaId, EtapaFeita>): EtapaAtual {
  const tem = (e: EtapaId) => feitas.has(e);
  if (a.status === "chegou" && a.precisa_liberacao)
    return { id: "liberacao", rotulo: "Aguardando liberação da chegada", classe: "bg-red-100 text-red-900", bola: "Operador", desde: a.chegou_em, donos: ["admin", "operador"], proximoClique: "Liberar a chegada" };
  if (a.operacao === "descarga" && a.status === "chegou" && a.docs_status === "pendencia")
    return { id: "divergencias", rotulo: "Com divergências", classe: "bg-red-100 text-red-900", bola: "Planejador/fornecedor", desde: a.docs_em ?? a.chegou_em, donos: ["admin", "fiscal"], proximoClique: "Reavaliar divergência" };
  if (a.operacao === "descarga" && a.status === "chegou" && a.docs_status === "pendente")
    return { id: "fiscal", rotulo: "Aguardando conferência fiscal", classe: "bg-amber-100 text-amber-950", bola: "Fiscal", desde: a.chegou_em, donos: ["admin", "fiscal"], proximoClique: "Conferir documentos" };
  if (a.status === "chegou")
    return { id: "doca", rotulo: "Aguardando doca", classe: "bg-blue-100 text-blue-900", bola: "Operador", desde: a.docs_em ?? a.chegou_em, donos: ["admin", "operador"], proximoClique: "Chamar para a doca" };
  if (tem("armazenamento") || a.status === "concluido")
    return { id: "concluido", rotulo: "Concluído", classe: "bg-green-100 text-green-900", bola: "—", desde: feitas.get("armazenamento")?.em ?? a.em_doca_em, donos: [], proximoClique: "Protocolo completo" };
  if (tem("fim_conferencia")) {
    const proximas = etapasDisponiveis(feitas).filter((e) => e !== "inicio_descarga" && e !== "fim_descarga");
    const proxima = proximas[0];
    const lancamento = !tem("lancamento");
    return {
      id: lancamento ? "lancamento" : "identificacao",
      rotulo: lancamento ? "Lançamento no ERP" : "Identificação / armazenamento",
      classe: "bg-violet-100 text-violet-900",
      bola: "Assistente",
      desde: feitas.get("fim_conferencia")?.em ?? a.em_doca_em,
      donos: proxima ? ETAPA_POR_ID[proxima].papeis : ["admin", "assistente"],
      proximoClique: proxima ? ETAPA_POR_ID[proxima].rotulo : "Abrir recebimento",
    };
  }
  const proximas = etapasDisponiveis(feitas);
  return {
    id: "na_doca",
    rotulo: "Na doca · conferência",
    classe: "bg-green-100 text-green-900",
    bola: "Descarga/conferência",
    desde: a.em_doca_em ?? a.chegou_em,
    donos: ["admin", "operador"],
    proximoClique: proximas.length ? ETAPA_POR_ID[proximas[0]].rotulo : "Abrir recebimento",
  };
}

/** "há 42 min", "parado há 2 dias" — pendência antiga não some por idade. */
function tempoParado(iso: string | null): string {
  if (!iso) return "";
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1440) return haTempo(iso);
  const dias = Math.floor(min / 1440);
  return `parado há ${dias} ${dias === 1 ? "dia" : "dias"}`;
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
  // Trocar de doca vivia só no cartão da grade "Docas agora" (removida a
  // pedido do Oséas em 28/12/2026); agora fica aqui, no expandido.
  const outrasDocas =
    patio && a.status === "em_doca"
      ? patio.livresPara(a.operacao).filter((d) => d.id !== a.doca_id)
      : [];
  const encerrado = a.status === "concluido" || a.status === "no_show";
  const minutos = Math.round((new Date(a.fim).getTime() - new Date(a.inicio).getTime()) / 60000);
  // Compacto, cerca de metade da altura: recolhido mostra só faixa de
  // horário + código, selos e nome, com a setinha para expandir. Operação,
  // placa, estadia e ações aparecem ao expandir.
  return (
    <details
      className={`group cartao min-w-0 p-4 ${atrasado ? "border-2 border-red-700" : ""} ${
        encerrado ? "opacity-70" : ""
      } ${a.status === "solicitado" ? "border-dashed border-amber-600" : ""}`}
    >
      <summary className="flex cursor-pointer flex-col gap-2 list-none [&::-webkit-details-marker]:hidden">
        <span className="flex items-center justify-between gap-2">
          <span className="font-mono text-sm text-apagado">
            {hora(a.inicio)}–{hora(a.fim)} · {a.codigo}
          </span>
          <span className="flex flex-wrap justify-end gap-1">
            <SeloPrioridade prioritaria={a.prioritaria} />
            <StatusPill status={a.status} atrasado={atrasado} />
          </span>
        </span>
        <span className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate font-semibold" title={nomeTransportadora(a) ?? "Transportadora a informar"}>
            {nomeTransportadora(a) ?? "Transportadora a informar"}
          </span>
          <span aria-hidden="true" className="shrink-0 font-semibold text-aco">
            <span className="group-open:hidden">▾</span>
            <span className="hidden group-open:inline">▴</span>
          </span>
        </span>
      </summary>
      <div className="mt-2 flex flex-col gap-2 border-t border-linha pt-2">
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
              <ChamarDoca id={a.id} origem={origem} docasLivres={patio.livresPara(a.operacao)} aguardaDocs={aguardaDocs(patio, a)} />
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
      {outrasDocas.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1 text-sm text-apagado">▸ Trocar de doca</summary>
          <div className="pt-2">
            <ChamarDoca id={a.id} origem={origem} docasLivres={outrasDocas} modo="trocar" />
          </div>
        </details>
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
      </div>
    </details>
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

  const supabase = await createClient();
  // Tudo que não depende de outra consulta vai junto, em paralelo — inclusive
  // a conferência do papel, que antes esperava sozinha antes de buscar qualquer
  // dado. Trocar de dia/mês recarrega esta página; cada ida ao banco em série
  // era tempo de tela parada. Quem não pode ficar na tela continua barrado
  // (redirect) e o banco só entrega dados da própria empresa (RLS).
  const desdeFluxo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [
    papel,
    { data: lista, error },
    { data: doMes },
    { data: unidadeData },
    { data: avulsasData },
    { data: fluxoData },
    { data: docsAntigosData },
  ] = await Promise.all([
    exigirPapel(PAPEIS_AGENDA),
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
      .select("id, limite_espera_min, conferencia_documental")
      .order("criado_em")
      .limit(1)
      .maybeSingle(),
    // Quem entrou sem agendamento e ainda está dentro (só no dia de hoje)
    ehHoje
      ? supabase
          .from("entradas")
          .select("id, tipo, placa, pessoa_nome, empresa_origem, entrada_em, setor")
          .is("saida_em", null)
          .order("entrada_em")
      : Promise.resolve({ data: [] }),
    // Cargas que já passaram pela portaria (Minha fila + acompanhamento).
    // Últimos 7 dias, mas pendência de documentos entra sem corte de idade.
    ehHoje
      ? supabase
          .from("agendamentos")
          .select(
            `id, codigo, unidade_id, status, operacao, placa, motorista_nome, fornecedor, transportadora_nome, qtd_paletes, prioritaria, precisa_liberacao, chegou_em, em_doca_em, docs_status, docs_em, transportadoras!agendamentos_transportadora_id_fkey(nome), docas(nome), ${SELECT_NOTAS}`,
          )
          .in("status", ["chegou", "em_doca", "liberado", "concluido"])
          .gte("chegou_em", desdeFluxo)
          .order("chegou_em")
          .limit(300)
      : Promise.resolve({ data: [] }),
    // Pendência/conferência de documentos antiga entra sem corte de idade
    ehHoje
      ? supabase
          .from("agendamentos")
          .select(
            `id, codigo, unidade_id, status, operacao, placa, motorista_nome, fornecedor, transportadora_nome, qtd_paletes, prioritaria, precisa_liberacao, chegou_em, em_doca_em, docs_status, docs_em, transportadoras!agendamentos_transportadora_id_fkey(nome), docas(nome), ${SELECT_NOTAS}`,
          )
          .eq("operacao", "descarga")
          .eq("status", "chegou")
          .in("docs_status", ["pendente", "pendencia"])
          .lt("chegou_em", desdeFluxo)
          .order("chegou_em")
          .limit(300)
      : Promise.resolve({ data: [] }),
  ]);
  const fluxo = [...((fluxoData ?? []) as unknown as Fluxo[]), ...((docsAntigosData ?? []) as unknown as Fluxo[])];
  const fluxoIds = fluxo.map((f) => f.id);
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
  const [
    patio,
    { data: bloqueiosData },
    { data: ocorrenciasData, count: ocorrenciasPendentes },
    { data: etapasData },
    { data: confData },
    { data: unidadesFluxoData },
  ] = await Promise.all([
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
    // Ocorrências esperando o planejador (só hoje, e só para admin/planejador;
    // a RLS já limita o planejador às dos fornecedores dele)
    ehHoje && veOcorrencias
      ? supabase
          .from("ocorrencias")
          .select("id, criado_em, agendamentos(codigo, placa, fornecedor)", { count: "exact" })
          .eq("status", "pendente")
          .order("criado_em")
          .limit(50)
      : Promise.resolve({ data: [], count: 0 }),
    // Etapas do protocolo de todas as cargas do fluxo, numa consulta só
    fluxoIds.length
      ? supabase.from("etapas_recebimento").select("agendamento_id, etapa, em, responsavel").in("agendamento_id", fluxoIds)
      : Promise.resolve({ data: [] }),
    // Última conferência de documentos (motivo da divergência e itens marcados)
    fluxoIds.length
      ? supabase
          .from("conferencias_docs")
          .select("agendamento_id, resultado, itens, observacao, por_nome, em")
          .in("agendamento_id", fluxoIds)
          .order("em", { ascending: false })
      : Promise.resolve({ data: [] }),
    // Checklist de documentos de cada unidade envolvida
    fluxo.length
      ? supabase
          .from("unidades")
          .select("id, conferencia_documental, itens_conferencia")
          .in("id", [...new Set(fluxo.map((f) => f.unidade_id))])
      : Promise.resolve({ data: [] }),
  ]);
  const etapasPorCarga = new Map<string, Map<EtapaId, EtapaFeita>>();
  for (const e of (etapasData ?? []) as { agendamento_id: string; etapa: EtapaId; em: string; responsavel: string }[]) {
    if (!etapasPorCarga.has(e.agendamento_id)) etapasPorCarga.set(e.agendamento_id, new Map());
    etapasPorCarga.get(e.agendamento_id)!.set(e.etapa, { etapa: e.etapa, em: e.em, responsavel: e.responsavel });
  }
  const ultimaConf = new Map<string, { resultado: string; itens: ItemConferencia[]; observacao: string | null; por_nome: string | null; em: string }>();
  for (const c of (confData ?? []) as { agendamento_id: string; resultado: string; itens: ItemConferencia[]; observacao: string | null; por_nome: string | null; em: string }[]) {
    if (!ultimaConf.has(c.agendamento_id)) ultimaConf.set(c.agendamento_id, c);
  }
  const unidadesFluxo = new Map(
    ((unidadesFluxoData ?? []) as { id: string; conferencia_documental: boolean | null; itens_conferencia: string[] | null }[]).map((u) => [u.id, u]),
  );
  const ocorrenciasFila = (ocorrenciasData ?? []) as unknown as {
    id: string;
    criado_em: string;
    agendamentos: { codigo: string; placa: string | null; fornecedor: string | null } | null;
  }[];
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

  const unidade = unidadeData as { limite_espera_min: number | null } | null;
  // Limite de espera no pátio (Lei 11.442/2007, art. 11 §5º: 5 h); padrão 300 min.
  const limiteMin = unidade?.limite_espera_min ?? 300;

  // Linha do tempo só com os horários que têm agendamento: horário vago não
  // aparece (decisão do Oséas em 28/12/2026, sem linha resumindo os livres).
  const horas = new Set<number>();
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
      ? [{ titulo: `${semLiberacao.length} chegou sem agendamento aprovado`, detalhe: detalhe(semLiberacao), href: "#minha-fila", ponto: "bg-red-600" }]
      : []),
    ...(atrasados.length
      ? [{ titulo: `${atrasados.length} ${atrasados.length === 1 ? "horário atrasado" : "horários atrasados"} (não chegou)`, detalhe: detalhe(atrasados), href: "#linha-do-tempo", ponto: "bg-red-600" }]
      : []),
    ...(estadiaCritica.length
      ? [{ titulo: `${estadiaCritica.length} perto do limite de estadia (${duracaoTexto(limiteMin)})`, detalhe: detalhe(estadiaCritica), href: "#linha-do-tempo", ponto: "bg-red-600" }]
      : []),
    // Pendência de documentos: alerta para quem resolve (fiscal, planejador, admin).
    // O status em si aparece para todos no acompanhamento do dia.
    ...(docsProblema.length && (papel === "admin" || papel === "fiscal" || papel === "planejador")
      ? [
          {
            titulo: `${docsProblema.length} com pendência de documentos / alerta na NF`,
            detalhe: detalhe(docsProblema),
            href: "#minha-fila",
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
            href: "#linha-do-tempo",
            ponto: "bg-slate-400",
          },
        ]
      : []),
  ];

  // Central pós-portaria: "Minha fila" é o que está com a bola na mão deste
  // papel; o acompanhamento mostra o status de cada etapa para todos, sem
  // botão nas etapas alheias. A trava de verdade é do servidor/banco (RPCs
  // conferem o papel); aqui só aparece a ação do dono da etapa.
  const comEtapa = fluxo.map((a) => ({ a, etapa: etapaAtual(a, etapasPorCarga.get(a.id) ?? new Map()) }));
  const ordemEtapa: Record<string, number> = { liberacao: 0, divergencias: 1, fiscal: 2, doca: 3, na_doca: 4, lancamento: 5, identificacao: 6, concluido: 7 };
  const porEspera = (x: (typeof comEtapa)[number], y: (typeof comEtapa)[number]) =>
    Number(y.a.prioritaria) - Number(x.a.prioritaria) || (x.etapa.desde ?? "").localeCompare(y.etapa.desde ?? "");
  const acompanhamento = [...comEtapa].sort(
    (x, y) => (ordemEtapa[x.etapa.id] ?? 9) - (ordemEtapa[y.etapa.id] ?? 9) || porEspera(x, y),
  );
  const minhaFila = comEtapa
    .filter(({ etapa }) => {
      if (papel === "admin") return etapa.id === "divergencias" || etapa.id === "liberacao" || etapa.id === "fiscal";
      if (papel === "planejador") return etapa.id === "divergencias";
      return etapa.donos.includes(papel) && etapa.id !== "concluido";
    })
    .sort(porEspera);
  const rotuloFila: Record<Papel, string> = {
    admin: "decisões e exceções",
    planejador: "pendências e ocorrências dos seus fornecedores",
    operador: "liberados para a doca e na doca",
    portaria: "",
    fiscal: "documentos a conferir",
    assistente: "pós-conferência: lançamento no ERP, identificação e armazenamento",
  };

  return (
    <main className="flex flex-col gap-5 p-4 sm:p-8">
      {ehHoje && <AutoAtualizar segundos={30} />}
      <div className="flex flex-col gap-1">
        <span className="text-sm text-apagado">{ehHoje ? "Hoje" : "Outro dia"}</span>
        <h1 className="text-3xl font-bold tracking-tight">{diaLongo(dia)}</h1>
        {params.aviso && (
          <p role="status" className="mt-2 rounded-lg bg-green-50 px-4 py-3 font-semibold text-green-900">
            {params.aviso}
          </p>
        )}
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
        <section aria-labelledby="minha-fila" className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 id="minha-fila" className="text-lg font-semibold">
              Minha fila · {minhaFila.length + (veOcorrencias ? ocorrenciasFila.length : 0)}
            </h2>
            <p className="text-sm text-apagado">
              {rotuloFila[papel]}. Depois da portaria, tudo se gerencia aqui: o status de cada etapa é visível para
              todos; o botão de ação só aparece para o dono da etapa.
            </p>
          </div>
          {minhaFila.length === 0 && ocorrenciasFila.length === 0 && (
            <p className="cartao p-5 text-apagado">
              Nada na sua fila agora. Quando uma carga chegar na sua etapa, ela aparece aqui com o próximo clique.
            </p>
          )}
          <div className="flex flex-col gap-2.5">
            {minhaFila.map(({ a, etapa }) => {
              const notas = (a.notas_fiscais ?? []).map((n) => n.numero).filter(Boolean).join(", ");
              const conf = ultimaConf.get(a.id);
              const unidade = unidadesFluxo.get(a.unidade_id);
              const itensUnidade = ((unidade?.itens_conferencia as string[] | null) ?? ITENS_PADRAO_CONFERENCIA).filter(Boolean);
              const marcados = new Map((conf?.itens ?? []).map((i) => [i.item, i.ok]));
              const ehFiscal = etapa.id === "fiscal" || etapa.id === "divergencias";
              return (
                <details key={a.id} className="group cartao min-w-0 border-l-4 border-l-marca p-4">
                  <summary className="flex cursor-pointer flex-col gap-1 list-none [&::-webkit-details-marker]:hidden">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="shrink-0 font-mono text-lg font-semibold">{a.placa ?? "—"}</span>
                        <span className="min-w-0 truncate font-semibold">{a.fornecedor ?? nomeTransportadora(a as never) ?? "—"}</span>
                        <SeloPrioridade prioritaria={a.prioritaria} />
                        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${etapa.classe}`}>{etapa.rotulo}</span>
                      </span>
                      <span aria-hidden="true" className="shrink-0 font-semibold text-aco">
                        <span className="group-open:hidden">▾</span>
                        <span className="hidden group-open:inline">▴</span>
                      </span>
                    </span>
                    <span className="text-sm text-apagado">
                      {[a.docas?.nome, a.qtd_paletes != null ? `${a.qtd_paletes} paletes` : null, notas ? `NF ${notas}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <span className="text-sm font-semibold">
                        <span aria-hidden="true" className="text-marca">● </span>
                        Bola com: {etapa.bola}
                        {etapa.desde ? ` · ${tempoParado(etapa.desde)}` : ""}
                      </span>
                      <span className="text-sm font-semibold text-marca">Próximo clique: {etapa.proximoClique} →</span>
                    </span>
                    {etapa.id === "divergencias" && conf?.observacao && (
                      <span className="mt-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
                        <b>Motivo:</b> {conf.observacao}
                      </span>
                    )}
                  </summary>
                  <div className="mt-3 flex flex-col gap-3 border-t border-linha pt-3">
                    {ehFiscal && (papel === "fiscal" || papel === "admin") ? (
                      <>
                        <ResumoNotas notas={a.notas_fiscais} />
                        <form action={conferirDocumentos} className="flex flex-col gap-3">
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="origem" value="/painel/agenda" />
                          <fieldset className="flex flex-col gap-2">
                            <legend className="rotulo">Marque o que está correto</legend>
                            {itensUnidade.map((item, i) => (
                              <label key={i} className="flex min-h-11 items-center gap-3 rounded-lg border border-linha px-3">
                                <input type="hidden" name={`item_${i}`} value={item} />
                                <input type="checkbox" name={`ok_${i}`} defaultChecked={marcados.get(item) === true} className="size-5" />
                                <span>{item}</span>
                              </label>
                            ))}
                          </fieldset>
                          <label className="flex flex-col gap-1">
                            <span className="rotulo">Observação (obrigatória se algum item não estiver OK)</span>
                            <textarea name="observacao" rows={3} maxLength={500} className="campo" />
                          </label>
                          <div className="flex flex-wrap gap-2">
                            <BotaoEnviar classe="btn-marca min-h-12 flex-1 px-6 text-base" pendente="Liberando…" nome="saida" valor="liberar">
                              Liberar para o recebimento →
                            </BotaoEnviar>
                            <BotaoEnviar
                              classe="btn min-h-12 flex-1 border border-red-300 bg-white px-6 text-base font-semibold text-red-800"
                              pendente="Registrando…"
                              nome="saida"
                              valor="pendencia"
                            >
                              Marcar pendência
                            </BotaoEnviar>
                          </div>
                        </form>
                        {papel === "admin" && unidade?.conferencia_documental !== false && (
                          <details className="rounded-lg border border-linha p-3">
                            <summary className="cursor-pointer text-sm font-semibold">Liberar sem conferir (urgência)</summary>
                            <form action={dispensarDocumentos} className="mt-3 flex flex-col gap-2">
                              <input type="hidden" name="id" value={a.id} />
                              <input type="hidden" name="origem" value="/painel/agenda" />
                              <label className="flex flex-col gap-1">
                                <span className="rotulo">Motivo</span>
                                <input name="motivo" required minLength={3} maxLength={300} className="campo" />
                              </label>
                              <div>
                                <BotaoEnviar classe="btn-claro" pendente="Dispensando…">
                                  Dispensar conferência
                                </BotaoEnviar>
                              </div>
                            </form>
                          </details>
                        )}
                      </>
                    ) : etapa.id === "liberacao" && chama ? (
                      <LiberarChegada id={a.id} origem={origem} />
                    ) : etapa.id === "doca" && chama ? (
                      <ChamarDoca
                        id={a.id}
                        origem={origem}
                        docasLivres={patio.livresPara(a.operacao)}
                        aguardaDocs={aguardaDocs(patio, a)}
                        semDocaTexto={`Nenhuma doca livre para ${a.operacao === "descarga" ? "descarga" : "carregamento"} agora`}
                      />
                    ) : etapa.id === "divergencias" && papel === "planejador" ? (
                      <p className="rounded-lg bg-chao px-3 py-2.5 text-sm font-semibold text-apagado" role="status">
                        Peça o ajuste dos documentos ao fornecedor. Depois do ajuste, o fiscal confere de novo e libera.
                      </p>
                    ) : (
                      <Link href={`/painel/recebimento/${a.id}`} className="btn-marca min-h-12 self-start px-6 text-base">
                        {etapa.proximoClique} →
                      </Link>
                    )}
                  </div>
                </details>
              );
            })}
            {veOcorrencias &&
              ocorrenciasFila.map((o) => (
                <article key={o.id} className="cartao flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-l-4 border-l-amber-500 p-4">
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-semibold">
                      Ocorrência aguardando o planejador
                      {o.agendamentos?.placa ? <span className="font-mono"> · {o.agendamentos.placa}</span> : null}
                      {o.agendamentos?.fornecedor ? ` · ${o.agendamentos.fornecedor}` : ""}
                    </span>
                    <span className="text-sm text-apagado">
                      Bola com: Planejador · {tempoParado(o.criado_em)} · repassar ao fornecedor
                    </span>
                  </span>
                  <Link href="/painel/ocorrencias" className="btn-claro min-h-11 px-4">
                    Abrir ocorrências →
                  </Link>
                </article>
              ))}
          </div>
        </section>
      )}

      {ehHoje && acompanhamento.length > 0 && (
        <section aria-labelledby="acompanhamento" className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 id="acompanhamento" className="text-lg font-semibold">
              Acompanhamento do dia — status para todos · {acompanhamento.length}
            </h2>
            <p className="text-sm text-apagado">
              Onde cada carga está e com quem está a bola. Sem botão nas etapas alheias: a ação fica na Minha fila de
              quem é dono da etapa.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            {acompanhamento.map(({ a, etapa }) => (
              <article
                key={a.id}
                className="cartao flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3"
              >
                <span className="shrink-0 font-mono font-semibold">{a.placa ?? "—"}</span>
                <span className="min-w-0 flex-1 truncate">{a.fornecedor ?? nomeTransportadora(a as never) ?? "—"}</span>
                <span className="text-sm text-apagado">
                  Bola com: {etapa.bola}
                  {etapa.desde ? ` · ${tempoParado(etapa.desde)}` : ""}
                </span>
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${etapa.classe}`}>{etapa.rotulo}</span>
                {etapa.donos.includes(papel) && etapa.id !== "concluido" && (
                  <span className="text-xs font-bold text-marca">sua etapa</span>
                )}
                {papel === "admin" && etapa.id !== "concluido" && (
                  <Link href={`/painel/recebimento/${a.id}`} className="text-xs font-bold text-marca underline underline-offset-2">
                    abrir etapa →
                  </Link>
                )}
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
        {agendamentos.length === 0 && (
          <p className="text-sm text-apagado">
            {textoBloqueioUnidade
              ? `Nenhum agendamento neste dia. ${textoBloqueioUnidade}`
              : "Nenhum agendamento neste dia."}
          </p>
        )}
        {linhas.map((h) => {
          const daHora = agendamentos.filter((a) => Number(hora(a.inicio).slice(0, 2)) === h);
          return (
            <div key={h} className="grid grid-cols-1 gap-3 border-b border-[#ECEEEA] pb-3 sm:grid-cols-[110px_1fr]">
              <span className="font-mono text-lg font-semibold">{String(h).padStart(2, "0")}:00</span>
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
            </div>
          );
        })}
      </section>
    </main>
  );
}
