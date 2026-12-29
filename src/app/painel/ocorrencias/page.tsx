import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { diaCurto, diaDoISO, haQuanto, hojeISO, hora } from "@/lib/datas";
import {
  formatarQuantidade,
  SELECT_OCORRENCIA,
  SITUACAO_OCORRENCIA,
  TIPOS_OCORRENCIA,
  type FotoOcorrencia,
  type ItemOcorrencia,
  type Ocorrencia,
  type SituacaoOcorrencia,
} from "@/lib/ocorrencias";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { mudarSituacao } from "./actions";

type Props = { searchParams: Promise<{ ver?: string; ok?: string; erro?: string }> };

export const metadata = { title: "Ocorrências · AgendaDoca" };

const FILTROS: { id: string; nome: string; status: SituacaoOcorrencia[]; vazio: string }[] = [
  { id: "abertas", nome: "Em aberto", status: ["rascunho", "pendente", "enviada"], vazio: "Nenhuma ocorrência em aberto." },
  { id: "encerradas", nome: "Encerradas", status: ["encerrada", "cancelada"], vazio: "Nenhuma ocorrência encerrada." },
];

const PONTO: Record<SituacaoOcorrencia, string> = {
  rascunho: "bg-gray-400",
  pendente: "bg-amber-500",
  enviada: "bg-blue-500",
  encerrada: "bg-green-500",
  cancelada: "bg-gray-300",
};

type OcorrenciaLista = Ocorrencia & {
  ocorrencia_itens: (ItemOcorrencia & { criado_em: string })[];
  ocorrencia_fotos: (FotoOcorrencia & { criado_em: string })[];
  agendamentos: { codigo: string; placa: string | null } | null;
};

/** "aguardando há 2 dias", "aberta hoje às 07:40", conforme a situação. */
function espera(o: OcorrenciaLista): string {
  switch (o.status) {
    case "rascunho":
      return diaDoISO(o.criado_em) === hojeISO() ? `aberta hoje às ${hora(o.criado_em)}` : `aberta ${haQuanto(o.criado_em)}`;
    case "pendente":
      return `aguardando ${haQuanto(o.concluida_em ?? o.criado_em)}`;
    case "enviada":
      return o.enviada_em ? `enviada ${haQuanto(o.enviada_em)}` : `aguardando ${haQuanto(o.criado_em)}`;
    case "encerrada":
      return o.encerrada_em ? `encerrada ${haQuanto(o.encerrada_em)}` : `aberta ${haQuanto(o.criado_em)}`;
    case "cancelada":
      return `aberta ${haQuanto(o.criado_em)}`;
  }
}

/** Próximo passo de quem está olhando, derivado da situação e do papel. */
function proximoPasso(o: OcorrenciaLista, papel: string): string | null {
  const registra = papel === "admin" || papel === "operador";
  const repassa = papel === "admin" || papel === "planejador";
  switch (o.status) {
    case "rascunho":
      return registra ? "concluir e enviar ao planejador" : "aguardando o registro ser concluído";
    case "pendente":
      return repassa ? "repassar ao fornecedor" : "aguardando o planejador repassar ao fornecedor";
    case "enviada":
      return "aguardando retorno do fornecedor";
    default:
      return null;
  }
}

export default async function Ocorrencias({ searchParams }: Props) {
  const { ver, ok, erro } = await searchParams;
  const papel = await exigirPapel(["admin", "operador", "planejador"]);
  const filtro = FILTROS.find((f) => f.id === ver) ?? FILTROS[0];
  const supabase = await createClient();
  // Itens e fotos vêm embutidos na mesma consulta (sem N+1 por cartão).
  const { data, error } = await supabase
    .from("ocorrencias")
    .select(
      `${SELECT_OCORRENCIA}, ocorrencia_itens(id, tipo, produto, quantidade, unidade_medida, descricao, criado_em), ocorrencia_fotos(id, path, legenda, criado_em), agendamentos(codigo, placa)`,
    )
    .in("status", filtro.status)
    .order("criado_em", { ascending: false })
    .limit(300);
  const lista = (data ?? []) as unknown as OcorrenciaLista[];

  // URLs assinadas das fotos de todos os cartões numa chamada só.
  const urls = new Map<string, string>();
  const caminhos = lista.flatMap((o) => o.ocorrencia_fotos.map((f) => f.path));
  if (caminhos.length) {
    const { data: assinadas } = await supabase.storage.from("ocorrencias").createSignedUrls(caminhos, 3600);
    (assinadas ?? []).forEach((d) => d.path && d.signedUrl && urls.set(d.path, d.signedUrl));
  }

  const registra = papel === "admin" || papel === "operador";

  return (
    <main className="flex max-w-4xl flex-col gap-5 p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold tracking-tight">Ocorrências</h1>
          <span className="text-sm text-apagado">Falta, sobra, avaria e outras divergências no recebimento</span>
        </div>
        {registra && (
          <Link href="/painel/ocorrencias/nova" className="btn-marca min-h-12">
            + Nova ocorrência
          </Link>
        )}
      </div>
      {papel === "planejador" && (
        <p className="text-sm text-apagado">
          Aqui aparecem as ocorrências dos seus fornecedores. Abra o dossiê, envie ao fornecedor e marque como enviada.
        </p>
      )}

      {ok && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
          {ok}
        </p>
      )}
      <AvisoErro mensagem={erro ?? (error ? "Não foi possível carregar as ocorrências." : undefined)} />

      <div role="group" aria-label="Filtro" className="flex gap-2">
        {FILTROS.map((f) => (
          <Link
            key={f.id}
            href={`/painel/ocorrencias?ver=${f.id}`}
            aria-current={f.id === filtro.id ? "page" : undefined}
            className={`btn text-sm ${f.id === filtro.id ? "bg-marca text-white" : "border border-linha bg-white text-ink"}`}
          >
            {f.nome}
          </Link>
        ))}
      </div>

      {lista.length === 0 && !error && <p className="cartao p-6 text-center text-apagado">{filtro.vazio}</p>}

      <ul className="flex flex-col gap-2">
        {lista.map((o) => {
          const sit = SITUACAO_OCORRENCIA[o.status];
          const itens = [...o.ocorrencia_itens].sort((a, b) => a.criado_em.localeCompare(b.criado_em));
          const fotos = [...o.ocorrencia_fotos].sort((a, b) => a.criado_em.localeCompare(b.criado_em));
          const tipos = Array.from(new Set(itens.map((i) => TIPOS_OCORRENCIA[i.tipo] ?? i.tipo)));
          const problema = tipos.length ? tipos.join(" + ") : "Sem itens registrados";
          const passo = proximoPasso(o, papel);
          const editavel = registra && o.status === "rascunho";
          const repassa = (papel === "admin" || papel === "planejador") && (o.status === "pendente" || o.status === "enviada");
          const meta = [
            o.nota_fiscal ? `NF ${o.nota_fiscal}` : null,
            o.agendamentos?.placa ? `placa ${o.agendamentos.placa}` : null,
            fotos.length ? `${fotos.length} ${fotos.length === 1 ? "foto anexada" : "fotos anexadas"}` : null,
          ].filter(Boolean);
          return (
            <li key={o.id}>
              <details className={`group cartao p-4 ${o.status === "cancelada" ? "opacity-70" : ""}`}>
                <summary className="flex cursor-pointer flex-col gap-0.5 list-none [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 font-semibold">
                      <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${PONTO[o.status]}`} />
                      <span className="min-w-0 truncate">
                        {problema}
                        {itens.length > 0 && ` · ${itens.length} ${itens.length === 1 ? "item" : "itens"}`}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${sit.classe}`}>{sit.rotulo}</span>
                      <span aria-hidden="true" className="font-semibold text-aco">
                        <span className="group-open:hidden">▾</span>
                        <span className="hidden group-open:inline">▴</span>
                      </span>
                    </span>
                  </span>
                  <span className="pl-[18px] text-sm text-[#3E4C55]">
                    {o.fornecedor ?? "Fornecedor a definir"} · {espera(o)}
                  </span>
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3 pl-[18px]">
                    {passo && <span className="text-sm text-apagado">Próximo passo: {passo}</span>}
                    <span className="ml-auto font-mono text-xs text-apagado">
                      {o.codigo}
                      {o.agendamentos?.codigo ? ` · ${o.agendamentos.codigo}` : ""}
                    </span>
                  </span>
                </summary>

                <div className="mt-3 flex flex-col gap-3 border-t border-linha pt-3">
                  {itens.length > 0 && (
                    <ul className="flex flex-col gap-1.5 text-sm">
                      {itens.map((i) => (
                        <li key={i.id} className="flex flex-col">
                          <span className="[overflow-wrap:anywhere]">
                            {tipos.length > 1 && <span className="font-semibold">{TIPOS_OCORRENCIA[i.tipo] ?? i.tipo} · </span>}
                            {i.produto} · <b>{formatarQuantidade(i.quantidade, i.unidade_medida)}</b>
                          </span>
                          {i.descricao && <span className="text-apagado">{i.descricao}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {o.resumo && (
                    <p className="whitespace-pre-line text-sm text-[#3E4C55]">
                      <span className="font-semibold text-ink">Resumo:</span> {o.resumo}
                    </p>
                  )}
                  {meta.length > 0 && <p className="text-sm text-apagado">{meta.join(" · ")}</p>}
                  {o.observacao_planejador && (
                    <p className="rounded-lg bg-chao p-3 text-sm">
                      <b>Planejador:</b> {o.observacao_planejador}
                    </p>
                  )}
                  {o.enviada_em && o.status !== "pendente" && (
                    <p className="text-sm text-apagado">
                      Enviada ao fornecedor em {diaCurto(diaDoISO(o.enviada_em))} {hora(o.enviada_em)}.
                    </p>
                  )}
                  {fotos.length > 0 && (
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {fotos.map((f) => {
                        const url = urls.get(f.path);
                        return url ? (
                          <a key={f.id} href={url} target="_blank" rel="noreferrer" title={f.legenda ?? "Foto da ocorrência"}>
                            <img
                              src={url}
                              alt={f.legenda ?? "Foto da ocorrência"}
                              className="aspect-square w-full rounded-lg object-cover"
                              loading="lazy"
                            />
                          </a>
                        ) : (
                          <span
                            key={f.id}
                            className="flex aspect-square items-center justify-center rounded-lg bg-chao text-xs text-apagado"
                          >
                            indisponível
                          </span>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {o.status === "rascunho" ? (
                      <Link href={`/painel/ocorrencias/${o.id}`} className="btn-marca min-h-12">
                        Continuar registro
                      </Link>
                    ) : (
                      <Link href={`/painel/ocorrencias/${o.id}/dossie`} className="btn-marca min-h-12">
                        Abrir dossiê
                      </Link>
                    )}
                    {editavel && (
                      <>
                        <form action={mudarSituacao}>
                          <input type="hidden" name="id" value={o.id} />
                          <input type="hidden" name="status" value="pendente" />
                          <input type="hidden" name="voltar_para" value="lista" />
                          <input type="hidden" name="ver" value={filtro.id} />
                          <BotaoEnviar classe="btn-claro min-h-12" pendente="Concluindo…">
                            Concluir e enviar ao planejador
                          </BotaoEnviar>
                        </form>
                        <form action={mudarSituacao}>
                          <input type="hidden" name="id" value={o.id} />
                          <input type="hidden" name="status" value="cancelada" />
                          <input type="hidden" name="voltar_para" value="lista" />
                          <input type="hidden" name="ver" value={filtro.id} />
                          <BotaoEnviar classe="btn min-h-12 border border-red-700 bg-white text-red-800" pendente="…">
                            Cancelar ocorrência
                          </BotaoEnviar>
                        </form>
                      </>
                    )}
                    {registra && o.status === "pendente" && (
                      <form action={mudarSituacao}>
                        <input type="hidden" name="id" value={o.id} />
                        <input type="hidden" name="status" value="rascunho" />
                        <input type="hidden" name="voltar_para" value="lista" />
                        <input type="hidden" name="ver" value={filtro.id} />
                        <BotaoEnviar classe="btn-claro min-h-12" pendente="…">
                          Reabrir para corrigir
                        </BotaoEnviar>
                      </form>
                    )}
                  </div>

                  {repassa && (
                    <form action={mudarSituacao} className="flex flex-col gap-2">
                      <input type="hidden" name="id" value={o.id} />
                      <input type="hidden" name="voltar_para" value="lista" />
                      <input type="hidden" name="ver" value={filtro.id} />
                      <label className="rotulo text-sm">
                        Observação (opcional)
                        <input
                          name="observacao"
                          maxLength={2000}
                          placeholder="Ex.: enviado por e-mail para comercial@fornecedor.com"
                          className="campo"
                        />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {o.status === "pendente" && (
                          <BotaoEnviar classe="btn-claro min-h-12" pendente="Salvando…" nome="status" valor="enviada">
                            Marcar como enviada ao fornecedor
                          </BotaoEnviar>
                        )}
                        <BotaoEnviar
                          classe="btn min-h-12 border border-linha bg-white text-ink"
                          pendente="Salvando…"
                          nome="status"
                          valor="encerrada"
                        >
                          Encerrar (resolvida)
                        </BotaoEnviar>
                      </div>
                    </form>
                  )}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
