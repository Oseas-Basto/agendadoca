import { formatarDoc, formatarMoeda, formatarPeso, formatarQtd } from "@/lib/nfe";
import type { NotaFiscal } from "@/lib/tipos";

function soma(notas: NotaFiscal[], campo: "valor_total" | "peso_bruto_kg" | "volumes"): number | null {
  const valores = notas.map((n) => n[campo]).filter((v): v is number => typeof v === "number");
  return valores.length ? valores.reduce((a, b) => a + b, 0) : null;
}

function dataCurta(iso: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" }).format(d);
}

function plural(n: number, um: string, varios: string) {
  return `${n} ${n === 1 ? um : varios}`;
}

/** Chave de 44 dígitos que aparece no nome do arquivo (muitos sistemas salvam a DANFE como "<chave>.pdf"). */
function chaveNoNome(nome: string | null): string | null {
  return nome?.replace(/\D/g, "").match(/\d{44}/)?.[0] ?? null;
}

/** Nome de arquivo longo: se for uma chave, mostra só o começo e o fim. */
function nomeCurto(nome: string | null): string {
  if (!nome) return "arquivo.pdf";
  const chave = chaveNoNome(nome);
  if (chave) return `DANFE …${chave.slice(-9)}.pdf`;
  return nome;
}

function BotaoBaixar({ id, tipo }: { id: string; tipo: "xml" | "pdf" }) {
  return (
    <a href={`/nota/${id}`} target="_blank" rel="noreferrer" className="btn-claro text-sm">
      Baixar {tipo === "xml" ? "XML" : "PDF"}
    </a>
  );
}

/**
 * Resumo das notas fiscais de um agendamento.
 * Cada XML (ou número digitado) é uma nota fiscal; PDFs são anexos. Quando o nome do PDF traz a
 * chave de acesso de uma nota do agendamento, o PDF aparece junto dessa nota.
 */
export function ResumoNotas({ notas, compacto = false }: { notas: NotaFiscal[] | null | undefined; compacto?: boolean }) {
  const lista = notas ?? [];
  if (lista.length === 0) {
    return compacto ? null : <p className="text-sm text-apagado">Nenhuma nota fiscal anexada.</p>;
  }

  const fiscais = lista.filter((n) => n.arquivo_tipo !== "pdf");
  const pdfs = lista.filter((n) => n.arquivo_tipo === "pdf");
  const chaves = new Set(fiscais.map((n) => n.chave).filter(Boolean));
  const pdfDaNota = new Map<string, NotaFiscal>(); // chave -> pdf
  const pdfsAvulsos: NotaFiscal[] = [];
  for (const p of pdfs) {
    const c = chaveNoNome(p.arquivo_nome);
    if (c && chaves.has(c) && !pdfDaNota.has(c)) pdfDaNota.set(c, p);
    else pdfsAvulsos.push(p);
  }

  const valor = soma(fiscais, "valor_total");
  const peso = soma(fiscais, "peso_bruto_kg");
  const volumes = soma(fiscais, "volumes");
  const totalItens = fiscais.reduce((a, n) => a + (n.itens?.length ?? 0), 0);
  const pedidos = Array.from(new Set(fiscais.flatMap((n) => n.pedidos ?? [])));

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {fiscais.length > 0 && <span className="font-semibold">{plural(fiscais.length, "nota fiscal", "notas fiscais")}</span>}
        {valor !== null && <span>{formatarMoeda(valor)}</span>}
        {peso !== null && <span>{formatarPeso(peso)}</span>}
        {volumes !== null && <span>{formatarQtd(volumes)} vol.</span>}
        {totalItens > 0 && <span className="text-apagado">{plural(totalItens, "item", "itens")}</span>}
        {pdfs.length > 0 && <span className="text-apagado">{plural(pdfs.length, "PDF anexo", "PDFs anexos")}</span>}
      </div>
      {pedidos.length > 0 && (
        <div className="text-sm [overflow-wrap:anywhere]">
          <span className="text-apagado">{pedidos.length === 1 ? "Pedido: " : "Pedidos: "}</span>
          <span className="font-mono font-semibold">{pedidos.join(", ")}</span>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        {fiscais.map((n) => {
          const pdf = n.chave ? pdfDaNota.get(n.chave) : undefined;
          return (
            <details key={n.id} className="group min-w-0 rounded-lg border border-linha bg-white">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">{n.numero ? `NF ${n.numero}` : "NF s/ nº"}</span>
                  {n.serie ? <span className="text-apagado"> · série {n.serie}</span> : null}
                  {n.pedidos?.length ? <span className="text-apagado"> · ped. {n.pedidos.join(", ")}</span> : null}
                  {n.emitente_nome ? <span className="text-apagado"> · {n.emitente_nome}</span> : null}
                  {pdf ? <span className="text-apagado"> · + PDF</span> : null}
                  {n.alertas?.length ? <span className="font-semibold text-red-800"> · ⚠ conferir</span> : null}
                </span>
                <span className="shrink-0 text-xs text-apagado group-open:hidden">ver</span>
                <span className="hidden shrink-0 text-xs text-apagado group-open:inline">fechar</span>
              </summary>
              <div className="flex min-w-0 flex-col gap-3 border-t border-linha p-3 text-sm">
                {!!n.alertas?.length && (
                  <ul className="flex flex-col gap-1 rounded-lg bg-red-50 px-3 py-2 text-red-900">
                    {n.alertas.map((a) => (
                      <li key={a}>⚠ {a}</li>
                    ))}
                  </ul>
                )}
                {n.arquivo_tipo === "xml" ? (
                  <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
                    <div className="min-w-0">
                      <dt className="text-xs text-apagado">Emitente</dt>
                      <dd className="[overflow-wrap:anywhere]">
                        {n.emitente_nome ?? "—"} <span className="font-mono text-xs">{formatarDoc(n.emitente_cnpj)}</span>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-apagado">Destinatário</dt>
                      <dd className="[overflow-wrap:anywhere]">
                        {n.destinatario_nome ?? "—"} <span className="font-mono text-xs">{formatarDoc(n.destinatario_doc)}</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-apagado">Emissão · valor</dt>
                      <dd>
                        {dataCurta(n.data_emissao) ?? "—"} · {formatarMoeda(n.valor_total)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-apagado">Peso bruto · volumes</dt>
                      <dd>
                        {formatarPeso(n.peso_bruto_kg)} · {n.volumes ?? "—"}
                        {n.especie ? ` ${n.especie.toLowerCase()}` : ""}
                      </dd>
                    </div>
                    {n.chave && (
                      <div className="min-w-0 sm:col-span-2">
                        <dt className="text-xs text-apagado">Chave de acesso</dt>
                        <dd className="break-all font-mono text-[11px] leading-relaxed">
                          {n.chave.replace(/(\d{4})(?=\d)/g, "$1 ")}
                        </dd>
                      </div>
                    )}
                  </dl>
                ) : (
                  <p className="text-xs text-apagado">Número informado pelo fornecedor, sem arquivo.</p>
                )}

                {n.itens?.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[480px] border-collapse text-xs">
                      <thead>
                        <tr className="text-left text-apagado">
                          <th className="py-1 pr-2 font-semibold">Código</th>
                          <th className="py-1 pr-2 font-semibold">Descrição</th>
                          {n.itens.some((it) => it.pedido) && <th className="py-1 pr-2 font-semibold">Pedido</th>}
                          <th className="py-1 pr-2 text-right font-semibold">Qtd</th>
                          <th className="py-1 pr-2 font-semibold">Un</th>
                          <th className="py-1 text-right font-semibold">Valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {n.itens.map((it, i) => (
                          <tr key={`${it.codigo}-${i}`} className="border-t border-[#ECEEEA]">
                            <td className="py-1 pr-2 font-mono">{it.codigo}</td>
                            <td className="py-1 pr-2">{it.descricao}</td>
                            {n.itens.some((x) => x.pedido) && (
                              <td className="py-1 pr-2 font-mono">
                                {it.pedido ?? ""}
                                {it.pedido && it.item_pedido ? `/${it.item_pedido}` : ""}
                              </td>
                            )}
                            <td className="py-1 pr-2 text-right font-mono">{formatarQtd(it.quantidade)}</td>
                            <td className="py-1 pr-2">{it.unidade ?? ""}</td>
                            <td className="py-1 text-right font-mono">{formatarMoeda(it.valor)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {(n.arquivo_tipo === "xml" || pdf) && (
                  <div className="flex flex-wrap gap-2">
                    {n.arquivo_tipo === "xml" && <BotaoBaixar id={n.id} tipo="xml" />}
                    {pdf && <BotaoBaixar id={pdf.id} tipo="pdf" />}
                  </div>
                )}
              </div>
            </details>
          );
        })}

        {pdfsAvulsos.map((p) => (
          <div
            key={p.id}
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-linha bg-white px-3 py-2 text-sm"
          >
            <span className="min-w-0 break-all" title={p.arquivo_nome ?? undefined}>
              <span className="font-semibold">Anexo PDF</span>
              <span className="text-apagado"> · {nomeCurto(p.arquivo_nome)}</span>
            </span>
            <BotaoBaixar id={p.id} tipo="pdf" />
          </div>
        ))}
      </div>
    </div>
  );
}
