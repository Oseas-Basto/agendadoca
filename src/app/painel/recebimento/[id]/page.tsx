import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoAtualizar } from "@/components/AutoAtualizar";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { ResumoNotas } from "@/components/ResumoNotas";
import { SeloPrioridade } from "@/components/SeloPrioridade";
import { hora } from "@/lib/datas";
import { exigirPapel, podeConferirDocs, PAPEIS_RECEBIMENTO } from "@/lib/papel";
import {
  DOCS_INFO,
  ETAPAS,
  ITENS_PADRAO_CONFERENCIA,
  minutosEntre,
  type DocsStatus,
  type EtapaFeita,
  type EtapaId,
  type ItemConferencia,
} from "@/lib/recebimento";
import { createClient } from "@/lib/supabase/server";
import { duracaoTexto, nomeTransportadora, SELECT_AGENDAMENTO, type Agendamento } from "@/lib/tipos";
import { carimbarEtapa, conferirDocumentos, desfazerEtapa, dispensarDocumentos } from "../actions";

export const metadata = { title: "Protocolo de recebimento · AgendaDoca" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; aviso?: string }> };

type Conferencia = {
  id: string;
  resultado: "ok" | "pendencia";
  itens: ItemConferencia[];
  observacao: string | null;
  por_nome: string | null;
  em: string;
};
type EtapaLinha = EtapaFeita & { por: string | null };

function Linha({ rotulo, valor }: { rotulo: string; valor: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-linha py-2 last:border-0">
      <dt className="text-sm text-apagado">{rotulo}</dt>
      <dd className="text-sm font-semibold">{valor}</dd>
    </div>
  );
}

export default async function DetalheRecebimento({ params, searchParams }: Props) {
  const { id } = await params;
  const { erro, aviso } = await searchParams;
  const papel = await exigirPapel(PAPEIS_RECEBIMENTO);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();

  const { data: ag } = await supabase
    .from("agendamentos")
    .select(`${SELECT_AGENDAMENTO}, unidade_id, operacao`)
    .eq("id", id)
    .maybeSingle();
  if (!ag) notFound();
  const a = ag as unknown as Agendamento & { unidade_id: string; operacao: string };
  if (a.operacao !== "descarga") notFound();

  const [{ data: unidade }, { data: confs }, { data: etapasData }, { data: auth }] = await Promise.all([
    supabase.from("unidades").select("conferencia_documental, itens_conferencia").eq("id", a.unidade_id).maybeSingle(),
    supabase
      .from("conferencias_docs")
      .select("id, resultado, itens, observacao, por_nome, em")
      .eq("agendamento_id", id)
      .order("em", { ascending: false }),
    supabase.from("etapas_recebimento").select("etapa, em, responsavel, por").eq("agendamento_id", id),
    supabase.auth.getUser(),
  ]);
  const meuId = auth.user?.id ?? null;
  const itensUnidade = ((unidade?.itens_conferencia as string[] | null) ?? ITENS_PADRAO_CONFERENCIA).filter(Boolean);
  const exige = unidade?.conferencia_documental !== false;
  const conferencias = (confs ?? []) as unknown as Conferencia[];
  const ultima = conferencias[0];
  const feitas = new Map<EtapaId, EtapaLinha>();
  for (const e of (etapasData ?? []) as EtapaLinha[]) feitas.set(e.etapa, e);

  const docs = (a.docs_status ?? "pendente") as DocsStatus;
  const info = DOCS_INFO[docs];
  const podeConferir = podeConferirDocs(papel) && (a.status === "chegou" || a.status === "em_doca") && (docs === "pendente" || docs === "pendencia");
  const naDoca = ["em_doca", "liberado", "concluido"].includes(a.status);
  // Itens marcados na última conferência com pendência, para não digitar tudo de novo
  const marcados = new Map((ultima?.itens ?? []).map((i) => [i.item, i.ok]));
  const transportadora = nomeTransportadora(a as never);

  return (
    <main className="flex max-w-4xl flex-col gap-6 p-4 sm:p-8">
      <AutoAtualizar segundos={30} />
      <div className="flex flex-col gap-1">
        <Link href="/painel/recebimento" className="text-sm text-apagado underline">
          ← Recebimento
        </Link>
        <h1 className="flex flex-wrap items-center gap-3 text-3xl font-bold tracking-tight">
          <span className="font-mono">{a.placa ?? "—"}</span>
          <SeloPrioridade prioritaria={a.prioritaria} />
          <span className={`rounded-full px-3 py-1 text-sm font-semibold ${info.classe}`}>{info.rotulo}</span>
        </h1>
        <p className="text-apagado">
          {a.codigo} · {a.fornecedor ?? "Fornecedor a informar"}
          {transportadora ? ` · ${transportadora}` : ""}
          {a.motorista_nome ? ` · ${a.motorista_nome}` : ""}
        </p>
      </div>

      <AvisoErro mensagem={erro} />
      {aviso && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
          {aviso}
        </p>
      )}

      <ResumoNotas notas={a.notas_fiscais} />

      {/* 1. Documentos */}
      <section className="cartao flex flex-col gap-4 p-5" aria-labelledby="docs">
        <h2 id="docs" className="text-lg font-semibold">
          1. Conferência de documentos
        </h2>
        {!exige && <p className="text-sm text-apagado">Esta unidade não exige a conferência de documentos antes da doca.</p>}
        {docs === "pendencia" && ultima?.observacao && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
            <b>Pendência:</b> {ultima.observacao}
            <span className="block text-xs text-red-800">
              {ultima.por_nome ?? "—"} · {hora(ultima.em)}
            </span>
          </p>
        )}
        {docs === "ok" && ultima && (
          <p className="text-sm text-green-900">
            Documentos conferidos por <b>{ultima.por_nome ?? "—"}</b> às {hora(ultima.em)}.
          </p>
        )}
        {docs === "dispensada" && (
          <p className="text-sm text-apagado">Conferência dispensada pelo administrador{ultima?.observacao ? `: ${ultima.observacao}` : "."}</p>
        )}

        {podeConferir ? (
          <form action={conferirDocumentos} className="flex flex-col gap-3">
            <input type="hidden" name="id" value={a.id} />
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
              <textarea name="observacao" rows={3} maxLength={500} className="campo" placeholder="Ex.: COA do lote 123 não veio; imposto divergente na NF" />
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
        ) : (
          (docs === "pendente" || docs === "pendencia") && (
            <p className="text-sm text-apagado">
              Aguardando conferência fiscal. No Recebimento o veículo aparece só como acompanhamento; a conferência é feita pelo fiscal, na tela do fiscal.
            </p>
          )
        )}

        {papel === "admin" && a.status === "chegou" && docs !== "dispensada" && docs !== "ok" && exige && (
          <details className="rounded-lg border border-linha p-3">
            <summary className="cursor-pointer text-sm font-semibold">Liberar sem conferir (urgência)</summary>
            <form action={dispensarDocumentos} className="mt-3 flex flex-col gap-2">
              <input type="hidden" name="id" value={a.id} />
              <label className="flex flex-col gap-1">
                <span className="rotulo">Motivo</span>
                <input name="motivo" required minLength={3} maxLength={300} className="campo" />
              </label>
              <div>
                <BotaoEnviar classe="btn-claro">Dispensar conferência</BotaoEnviar>
              </div>
            </form>
          </details>
        )}

        {conferencias.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold">Histórico de conferências ({conferencias.length})</summary>
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {conferencias.map((c) => (
                <li key={c.id} className="rounded-lg bg-chao p-3">
                  <b className={c.resultado === "ok" ? "text-green-800" : "text-red-800"}>{c.resultado === "ok" ? "OK" : "Pendência"}</b> ·{" "}
                  {c.por_nome ?? "—"} · {hora(c.em)}
                  <ul className="mt-1 text-apagado">
                    {c.itens.map((i, k) => (
                      <li key={k}>
                        {i.ok ? "✔" : "✘"} {i.item}
                      </li>
                    ))}
                  </ul>
                  {c.observacao && <p className="mt-1">{c.observacao}</p>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* 2. Protocolo */}
      <section className="cartao flex flex-col gap-3 p-5" aria-labelledby="protocolo">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="protocolo" className="text-lg font-semibold">
            2. Protocolo de recebimento
          </h2>
          <Link href={`/painel/recebimento/${a.id}/protocolo`} className="btn-claro text-sm">
            Imprimir protocolo
          </Link>
        </div>
        <dl>
          <Linha rotulo="Chegada na portaria" valor={a.chegou_em ? hora(a.chegou_em) : "—"} />
          <Linha rotulo="Documentos conferidos" valor={a.docs_em ? hora(a.docs_em) : docs === "dispensada" ? "Dispensada" : "—"} />
          <Linha rotulo="Encostou na doca" valor={a.em_doca_em ? `${hora(a.em_doca_em)}${a.docas?.nome ? ` · ${a.docas.nome}` : ""}` : "—"} />
        </dl>

        {!naDoca && <p className="text-sm text-apagado">As etapas abaixo liberam quando o caminhão for chamado para a doca.</p>}

        <ul className="flex flex-col gap-2">
          {ETAPAS.map((e) => {
            const feita = feitas.get(e.id);
            const prereq = e.depende ? feitas.get(e.depende) : null;
            const liberada = naDoca && (!e.depende || !!prereq);
            const meu = e.papeis.includes(papel);
            const dependente = ETAPAS.find((x) => x.depende === e.id && feitas.has(x.id));
            const podeDesfazer = !!feita && !dependente && (papel === "admin" || (!!meuId && feita.por === meuId));
            return (
              <li key={e.id} className={`flex flex-col gap-2 rounded-lg border p-3 ${feita ? "border-green-300 bg-green-50" : "border-linha"}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold">
                    {feita ? "✔ " : ""}
                    {e.rotulo}
                  </span>
                  <span className="text-xs text-apagado">{e.grupo}</span>
                </div>
                {feita ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      {hora(feita.em)} · {feita.responsavel}
                      {prereq && minutosEntre(prereq.em, feita.em) != null ? ` · ${duracaoTexto(minutosEntre(prereq.em, feita.em)!)} após a etapa anterior` : ""}
                    </span>
                    {podeDesfazer && (
                      <form action={desfazerEtapa}>
                        <input type="hidden" name="id" value={a.id} />
                        <input type="hidden" name="etapa" value={e.id} />
                        <BotaoEnviar classe="text-sm underline" pendente="Desfazendo…">
                          Desfazer
                        </BotaoEnviar>
                      </form>
                    )}
                  </div>
                ) : liberada && meu ? (
                  <form action={carimbarEtapa} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="etapa" value={e.id} />
                    <label className="flex min-w-40 flex-1 flex-col gap-1">
                      <span className="rotulo">Responsável (opcional)</span>
                      <input name="responsavel" maxLength={80} className="campo" placeholder="Seu nome, se for outra pessoa" />
                    </label>
                    <label className="flex w-28 flex-col gap-1">
                      <span className="rotulo">Hora</span>
                      <input name="horario" type="time" className="campo" aria-label="Hora (vazio = agora)" />
                    </label>
                    <BotaoEnviar pendente="Registrando…">Registrar agora</BotaoEnviar>
                  </form>
                ) : (
                  <p className="text-sm text-apagado">
                    {!naDoca
                      ? "Aguardando a doca."
                      : !liberada
                        ? "Aguardando a etapa anterior."
                        : "Etapa do " + e.papeis.filter((p) => p !== "admin").join(" ou ") + "."}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
