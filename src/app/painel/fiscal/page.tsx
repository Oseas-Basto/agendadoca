import Link from "next/link";
import { AutoAtualizar } from "@/components/AutoAtualizar";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { ResumoNotas } from "@/components/ResumoNotas";
import { SeloPrioridade } from "@/components/SeloPrioridade";
import { hojeISO, hora, limitesDoDia } from "@/lib/datas";
import { exigirPapel, type Papel } from "@/lib/papel";
import { haTempo } from "@/lib/patio";
import {
  DOCS_INFO,
  ITENS_PADRAO_CONFERENCIA,
  type DocsStatus,
  type ItemConferencia,
} from "@/lib/recebimento";
import { createClient } from "@/lib/supabase/server";
import { nomeTransportadora, SELECT_NOTAS, type NotaFiscal } from "@/lib/tipos";
import { conferirDocumentos, dispensarDocumentos } from "../recebimento/actions";

export const metadata = { title: "Fiscal · AgendaDoca" };

type Props = { searchParams: Promise<{ erro?: string; aviso?: string }> };

type Linha = {
  id: string;
  codigo: string;
  unidade_id: string;
  placa: string | null;
  motorista_nome: string | null;
  fornecedor: string | null;
  transportadora_nome: string | null;
  transportadoras: { nome: string } | null;
  qtd_paletes: number | null;
  prioritaria: boolean;
  chegou_em: string | null;
  docs_status: DocsStatus;
  docs_em: string | null;
  notas_fiscais: NotaFiscal[] | null;
};

type Conferencia = {
  agendamento_id: string;
  resultado: "ok" | "pendencia";
  itens: ItemConferencia[];
  observacao: string | null;
  por_nome: string | null;
  em: string;
};

/** "há 42 min", "há 3h", "parado há 2 dias" — pendência antiga não some por idade. */
function tempoParado(iso: string | null): string {
  if (!iso) return "";
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1440) return haTempo(iso);
  const dias = Math.floor(min / 1440);
  return `parado há ${dias} ${dias === 1 ? "dia" : "dias"}`;
}

function CartaoFiscal({
  a,
  itensUnidade,
  exige,
  ultima,
  papel,
}: {
  a: Linha;
  itensUnidade: string[];
  exige: boolean;
  ultima?: Conferencia;
  papel: Papel;
}) {
  const pendencia = a.docs_status === "pendencia";
  const info = DOCS_INFO[a.docs_status];
  const transportadora = nomeTransportadora(a as never);
  const notas = (a.notas_fiscais ?? []).map((n) => n.numero).filter(Boolean).join(", ");
  const marcados = new Map((ultima?.itens ?? []).map((i) => [i.item, i.ok]));
  const bola = pendencia
    ? "Bola com: planejador/fornecedor · aguardando o ajuste dos documentos"
    : `Bola com: fiscal${a.chegou_em ? ` · ${haTempo(a.chegou_em)}` : ""}`;
  const linha2 = [
    a.chegou_em ? `Check-in ${hora(a.chegou_em)}` : null,
    notas ? `NF ${notas}` : "Sem NF anexada",
    a.qtd_paletes != null ? `${a.qtd_paletes} paletes` : null,
    transportadora,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <details
      className={`group cartao min-w-0 border-l-4 p-4 ${pendencia ? "border-l-red-700" : "border-l-amber-600"}`}
    >
      <summary className="flex cursor-pointer flex-col gap-1 list-none [&::-webkit-details-marker]:hidden">
        <span className="flex items-baseline justify-between gap-3">
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="shrink-0 font-mono text-lg font-semibold">{a.placa ?? "—"}</span>
            <span className="min-w-0 truncate font-semibold">{a.fornecedor ?? "Fornecedor a informar"}</span>
            <SeloPrioridade prioritaria={a.prioritaria} />
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${info.classe}`}>
              {pendencia ? `Pendência · ${tempoParado(a.docs_em ?? ultima?.em ?? a.chegou_em)}` : info.rotulo}
            </span>
            <span aria-hidden="true" className="font-semibold text-aco">
              <span className="group-open:hidden">▾</span>
              <span className="hidden group-open:inline">▴</span>
            </span>
          </span>
        </span>
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <span className="text-sm font-semibold">
            <span aria-hidden="true" className={pendencia ? "text-red-700" : "text-marca"}>
              ●{" "}
            </span>
            {bola}
          </span>
          <span className="text-sm font-semibold text-marca">
            {pendencia ? "Conferir de novo →" : "Conferir documentos →"}
          </span>
        </span>
        <span className="text-sm text-apagado">{linha2}</span>
        {pendencia && ultima?.observacao && (
          <span className="mt-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
            <b>Motivo:</b> {ultima.observacao}
            <span className="block text-xs text-red-800">
              {ultima.por_nome ?? "—"} · {hora(ultima.em)}
            </span>
          </span>
        )}
      </summary>

      <div className="mt-3 flex flex-col gap-3 border-t border-linha pt-3">
        <ResumoNotas notas={a.notas_fiscais} />
        {!exige && (
          <p className="text-sm text-apagado">Esta unidade não exige a conferência de documentos antes da doca.</p>
        )}
        <form action={conferirDocumentos} className="flex flex-col gap-3">
          <input type="hidden" name="id" value={a.id} />
          <input type="hidden" name="origem" value="/painel/fiscal" />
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
            <textarea
              name="observacao"
              rows={3}
              maxLength={500}
              className="campo"
              placeholder="Ex.: COA do lote 123 não veio; imposto divergente na NF"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <BotaoEnviar
              classe="btn-marca min-h-12 flex-1 px-6 text-base"
              pendente="Liberando…"
              nome="saida"
              valor="liberar"
            >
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
          <p className="text-xs text-apagado">
            Ao liberar, o cartão nasce na fila do armazém. Na pendência, o veículo não vai para o armazém.
          </p>
        </form>

        {papel === "admin" && exige && (
          <details className="rounded-lg border border-linha p-3">
            <summary className="cursor-pointer text-sm font-semibold">Liberar sem conferir (urgência)</summary>
            <form action={dispensarDocumentos} className="mt-3 flex flex-col gap-2">
              <input type="hidden" name="id" value={a.id} />
              <input type="hidden" name="origem" value="/painel/fiscal" />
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

        <Link href={`/painel/recebimento/${a.id}`} className="self-start text-sm text-apagado underline">
          Abrir detalhe e histórico de conferências →
        </Link>
      </div>
    </details>
  );
}

export default async function Fiscal({ searchParams }: Props) {
  const { erro, aviso } = await searchParams;
  const papel = await exigirPapel(["admin", "fiscal"]);
  const supabase = await createClient();
  const { de, ate } = limitesDoDia(hojeISO());

  // Sem corte de dias: pendência de documento não some da tela por idade.
  const [{ data, error }, { count: liberadosHoje }] = await Promise.all([
    supabase
      .from("agendamentos")
      .select(
        `id, codigo, unidade_id, placa, motorista_nome, fornecedor, transportadora_nome, qtd_paletes, prioritaria, chegou_em, docs_status, docs_em, transportadoras!agendamentos_transportadora_id_fkey(nome), ${SELECT_NOTAS}`,
      )
      .eq("operacao", "descarga")
      .eq("status", "chegou")
      .in("docs_status", ["pendente", "pendencia"])
      .order("chegou_em")
      .limit(300),
    supabase
      .from("agendamentos")
      .select("id", { count: "exact", head: true })
      .eq("operacao", "descarga")
      .in("docs_status", ["ok", "dispensada"])
      .gte("docs_em", de)
      .lt("docs_em", ate),
  ]);
  const linhas = (data ?? []) as unknown as Linha[];
  const ids = linhas.map((l) => l.id);
  const unidadeIds = [...new Set(linhas.map((l) => l.unidade_id))];

  const [{ data: unidadesData }, { data: confData }] = await Promise.all([
    unidadeIds.length
      ? supabase.from("unidades").select("id, conferencia_documental, itens_conferencia").in("id", unidadeIds)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase
          .from("conferencias_docs")
          .select("agendamento_id, resultado, itens, observacao, por_nome, em")
          .in("agendamento_id", ids)
          .order("em", { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);

  const unidades = new Map(
    ((unidadesData ?? []) as { id: string; conferencia_documental: boolean | null; itens_conferencia: string[] | null }[]).map(
      (u) => [u.id, u],
    ),
  );
  const ultimas = new Map<string, Conferencia>();
  for (const c of (confData ?? []) as unknown as Conferencia[]) {
    if (!ultimas.has(c.agendamento_id)) ultimas.set(c.agendamento_id, c);
  }

  const prio = (a: Linha, b: Linha) =>
    Number(b.prioritaria) - Number(a.prioritaria) || (a.chegou_em ?? "").localeCompare(b.chegou_em ?? "");
  const fila = linhas.filter((l) => l.docs_status === "pendente").sort(prio);
  const pendencias = linhas.filter((l) => l.docs_status === "pendencia").sort(prio);

  const cartao = (a: Linha) => {
    const u = unidades.get(a.unidade_id);
    return (
      <CartaoFiscal
        key={a.id}
        a={a}
        papel={papel}
        exige={u?.conferencia_documental !== false}
        itensUnidade={((u?.itens_conferencia as string[] | null) ?? ITENS_PADRAO_CONFERENCIA).filter(Boolean)}
        ultima={ultimas.get(a.id)}
      />
    );
  };

  const contadores = [
    { valor: fila.length, rotulo: "Aguardando conferência", classe: "bg-amber-100 text-amber-900" },
    { valor: pendencias.length, rotulo: "Pendências de documento", classe: "bg-red-100 text-red-900" },
    { valor: liberadosHoje ?? 0, rotulo: "Liberados hoje", classe: "bg-green-100 text-green-900" },
  ];

  return (
    <main className="flex flex-col gap-6 p-4 sm:p-8">
      <AutoAtualizar segundos={20} />
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-3xl font-bold tracking-tight">Fiscal — documentos</h1>
          <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-marca-escuro">SÓ FISCAL / ADMIN</span>
        </div>
        <p className="text-apagado">Tela intermediária entre a Portaria e o Recebimento.</p>
      </div>

      <ol className="cartao flex flex-col items-stretch gap-2 p-3 sm:flex-row sm:items-center" aria-label="Posição no fluxo">
        <li className="flex-1 rounded-lg border border-linha bg-chao px-4 py-2 text-center">
          <b>1 · Portaria</b>
          <span className="block text-sm text-apagado">check-in com foto</span>
        </li>
        <li aria-hidden="true" className="hidden font-bold text-apagado sm:block">
          ›
        </li>
        <li className="flex-1 rounded-lg bg-marca px-4 py-2 text-center text-white" aria-current="step">
          <b>2 · Fiscal</b>
          <span className="block text-sm">conferência de documentos</span>
        </li>
        <li aria-hidden="true" className="hidden font-bold text-apagado sm:block">
          ›
        </li>
        <li className="flex-1 rounded-lg border border-linha bg-chao px-4 py-2 text-center">
          <b>3 · Recebimento</b>
          <span className="block text-sm text-apagado">armazém: doca e descarga</span>
        </li>
      </ol>
      <p className="-mt-3 font-semibold text-marca-escuro">
        No Recebimento, a equipe do armazém só acompanha: o veículo aparece como “Aguardando conferência fiscal” ou “Com divergências”, sem abrir a conferência. Depois da liberação, ela chama para a doca.
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {contadores.map((c) => (
          <p key={c.rotulo} className="cartao flex items-center gap-3 px-4 py-3">
            <span className={`rounded-lg px-3 py-1 text-2xl font-bold ${c.classe}`}>{c.valor}</span>
            <b>{c.rotulo}</b>
          </p>
        ))}
      </div>

      <AvisoErro mensagem={erro ?? (error ? "Não foi possível carregar a fila do fiscal." : undefined)} />
      {aviso && (
        <p role="status" className="rounded-lg bg-green-50 px-4 py-3 text-base font-semibold text-green-900">
          {aviso}
        </p>
      )}

      <section aria-labelledby="sec-fila-fiscal" className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5 border-l-4 border-l-amber-600 pl-3">
          <h2 id="sec-fila-fiscal" className="text-lg font-semibold">
            Fila do fiscal — quem espera há mais tempo, primeiro{fila.length ? ` · ${fila.length}` : ""}
          </h2>
          <p className="text-sm text-apagado">Veículos que fizeram check-in e aguardam a conferência dos documentos.</p>
        </div>
        {fila.length === 0 ? (
          <p className="cartao p-6 text-apagado">
            Nenhum veículo aguardando conferência. Quando um caminhão fizer check-in na portaria, ele aparece aqui.
          </p>
        ) : (
          <div className="flex flex-col gap-3">{fila.map(cartao)}</div>
        )}
      </section>

      {pendencias.length > 0 && (
        <section aria-labelledby="sec-pendencias-fiscal" className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5 border-l-4 border-l-red-700 pl-3">
            <h2 id="sec-pendencias-fiscal" className="text-lg font-semibold">
              Pendências de documento — paradas aqui, fora da fila do armazém · {pendencias.length}
            </h2>
            <p className="text-sm text-apagado">
              Pendência não some por idade: só sai ao liberar ou cancelar com motivo. Depois do ajuste, conferir de novo.
            </p>
          </div>
          <div className="flex flex-col gap-3">{pendencias.map(cartao)}</div>
        </section>
      )}
    </main>
  );
}
