import Link from "next/link";
import { notFound } from "next/navigation";
import { BotaoImprimir } from "@/components/BotaoImprimir";
import { FUSO } from "@/lib/datas";
import { formatarDoc } from "@/lib/nfe";
import {
  formatarQuantidade,
  SELECT_OCORRENCIA,
  SITUACAO_OCORRENCIA,
  TIPOS_OCORRENCIA,
  type FotoOcorrencia,
  type ItemOcorrencia,
  type Ocorrencia,
} from "@/lib/ocorrencias";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";

type Props = { params: Promise<{ id: string }> };

export const metadata = { title: "Dossiê de ocorrência · AgendaDoca" };

const dataHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: FUSO,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
function quando(iso: string | null | undefined) {
  return iso ? dataHora.format(new Date(iso)) : "—";
}

type AgendamentoDossie = {
  codigo: string;
  inicio: string;
  chegou_em: string | null;
  em_doca_em: string | null;
  saiu_em: string | null;
  placa: string | null;
  motorista_nome: string | null;
  transportadora_nome: string | null;
  qtd_paletes: number | null;
  docas: { nome: string } | null;
  transportadoras: { nome: string; cnpj: string | null } | null;
  notas_fiscais: { numero: string | null; serie: string | null; chave: string | null; valor_total: number | null }[];
};

/** Dossiê da ocorrência para o planejador enviar ao fornecedor (imprimir ou salvar em PDF). */
export default async function Dossie({ params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  await exigirPapel(["admin", "operador", "planejador"]);
  const supabase = await createClient();

  const { data } = await supabase
    .from("ocorrencias")
    .select(
      `${SELECT_OCORRENCIA}, ocorrencia_itens(id, tipo, produto, quantidade, unidade_medida, descricao, criado_em), ocorrencia_fotos(id, path, legenda, criado_em), ` +
        "fornecedores(nome, cnpj), " +
        "agendamentos(codigo, inicio, chegou_em, em_doca_em, saiu_em, placa, motorista_nome, transportadora_nome, qtd_paletes, docas(nome), transportadoras(nome, cnpj), notas_fiscais(numero, serie, chave, valor_total))",
    )
    .eq("id", id)
    .maybeSingle();
  const o = data as unknown as
    | (Ocorrencia & {
        ocorrencia_itens: (ItemOcorrencia & { criado_em: string })[];
        ocorrencia_fotos: (FotoOcorrencia & { criado_em: string })[];
        fornecedores: { nome: string; cnpj: string } | null;
        agendamentos: AgendamentoDossie | null;
      })
    | null;
  if (!o) notFound();

  const [{ data: empresa }, { data: autor }] = await Promise.all([
    supabase.from("empresas").select("nome, cnpj").maybeSingle(),
    o.criado_por ? supabase.from("usuarios").select("nome").eq("id", o.criado_por).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const itens = [...o.ocorrencia_itens].sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  const fotos = [...o.ocorrencia_fotos].sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  const urls = new Map<string, string>();
  if (fotos.length) {
    const { data: assinadas } = await supabase.storage.from("ocorrencias").createSignedUrls(
      fotos.map((f) => f.path),
      3600,
    );
    (assinadas ?? []).forEach((d) => d.path && d.signedUrl && urls.set(d.path, d.signedUrl));
  }
  const ag = o.agendamentos;
  const transportadora = ag?.transportadoras?.nome ?? ag?.transportadora_nome ?? null;

  const Linha = ({ rotulo, valor }: { rotulo: string; valor: React.ReactNode }) => (
    <div className="flex flex-col">
      <dt className="text-xs uppercase tracking-wider text-apagado">{rotulo}</dt>
      <dd className="font-medium [overflow-wrap:anywhere]">{valor || "—"}</dd>
    </div>
  );

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 bg-white p-4 text-ink sm:p-8 print:max-w-none print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/painel/ocorrencias/${o.id}`} className="text-sm text-apagado underline underline-offset-2">
          ← Voltar à ocorrência
        </Link>
        <BotaoImprimir />
      </div>

      <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-ink pb-4">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-apagado">
            {(empresa?.nome as string | undefined) ?? ""}
            {empresa?.cnpj ? ` · CNPJ ${formatarDoc(empresa.cnpj as string)}` : ""}
          </span>
          <h1 className="text-2xl font-bold">Dossiê de ocorrência de recebimento</h1>
          <span className="font-mono text-lg">{o.codigo}</span>
        </div>
        <div className="flex flex-col items-end gap-1 text-sm">
          <span className={`rounded-full px-3 py-1 font-bold ${SITUACAO_OCORRENCIA[o.status].classe}`}>
            {SITUACAO_OCORRENCIA[o.status].rotulo}
          </span>
          <span>Registrada em {quando(o.criado_em)}</span>
          {autor?.nome && <span>por {autor.nome as string}</span>}
        </div>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Fornecedor e recebimento</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
          <Linha rotulo="Fornecedor" valor={o.fornecedores?.nome ?? o.fornecedor} />
          <Linha rotulo="CNPJ do fornecedor" valor={o.fornecedores?.cnpj ? formatarDoc(o.fornecedores.cnpj) : null} />
          <Linha
            rotulo="Nota(s) fiscal(is)"
            valor={
              o.nota_fiscal ??
              (ag?.notas_fiscais.length ? ag.notas_fiscais.map((n) => `${n.numero ?? "s/nº"}${n.serie ? `-${n.serie}` : ""}`).join(", ") : null)
            }
          />
          <Linha rotulo="Agendamento" valor={ag?.codigo} />
          <Linha rotulo="Horário agendado" valor={ag ? quando(ag.inicio) : null} />
          <Linha rotulo="Chegada na portaria" valor={ag ? quando(ag.chegou_em) : null} />
          <Linha rotulo="Entrada na doca" valor={ag ? `${quando(ag.em_doca_em)}${ag.docas?.nome ? ` · ${ag.docas.nome}` : ""}` : null} />
          <Linha rotulo="Saída" valor={ag ? quando(ag.saiu_em) : null} />
          <Linha rotulo="Paletes" valor={ag?.qtd_paletes != null ? String(ag.qtd_paletes) : null} />
          <Linha rotulo="Transportadora" valor={transportadora} />
          <Linha rotulo="Placa" valor={ag?.placa} />
          <Linha rotulo="Motorista" valor={ag?.motorista_nome} />
        </dl>
        {ag?.notas_fiscais.some((n) => n.chave) && (
          <div className="text-xs text-apagado">
            Chaves de acesso:{" "}
            {ag.notas_fiscais
              .filter((n) => n.chave)
              .map((n) => n.chave)
              .join(" · ")}
          </div>
        )}
      </section>

      {o.resumo && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Descrição</h2>
          <p className="whitespace-pre-line text-sm">{o.resumo}</p>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Itens com divergência ({itens.length})</h2>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b-2 border-ink text-left">
              <th className="py-2 pr-3">#</th>
              <th className="py-2 pr-3">Ocorrência</th>
              <th className="py-2 pr-3">Produto</th>
              <th className="py-2 pr-3 text-right">Quantidade</th>
              <th className="py-2">Detalhe</th>
            </tr>
          </thead>
          <tbody>
            {itens.map((i, n) => (
              <tr key={i.id} className="border-b border-linha align-top">
                <td className="py-2 pr-3 text-apagado">{n + 1}</td>
                <td className="py-2 pr-3 font-semibold">{TIPOS_OCORRENCIA[i.tipo] ?? i.tipo}</td>
                <td className="py-2 pr-3 [overflow-wrap:anywhere]">{i.produto}</td>
                <td className="py-2 pr-3 text-right font-mono">{formatarQuantidade(i.quantidade, i.unidade_medida)}</td>
                <td className="py-2 [overflow-wrap:anywhere]">{i.descricao ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {fotos.length > 0 && (
        <section className="flex flex-col gap-2 print:break-before-page">
          <h2 className="text-lg font-semibold">Fotos ({fotos.length})</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 print:grid-cols-2">
            {fotos.map((f, n) => {
              const url = urls.get(f.path);
              return (
                <figure key={f.id} className="flex break-inside-avoid flex-col gap-1">
                  {url ? (
                    <img src={url} alt={f.legenda ?? `Foto ${n + 1}`} className="w-full rounded-lg border border-linha object-contain" />
                  ) : (
                    <span className="flex aspect-square items-center justify-center rounded-lg bg-chao text-xs">foto indisponível</span>
                  )}
                  <figcaption className="text-xs">
                    Foto {n + 1}
                    {f.legenda ? ` · ${f.legenda}` : ""} · {quando(f.criado_em)}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </section>
      )}

      {o.observacao_planejador && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Observação do planejador</h2>
          <p className="text-sm">{o.observacao_planejador}</p>
        </section>
      )}

      <section className="mt-6 grid grid-cols-1 gap-10 pt-6 text-sm sm:grid-cols-2 print:grid-cols-2">
        <div className="flex flex-col gap-1 border-t border-ink pt-2">
          <span>Responsável pelo recebimento</span>
          <span className="text-apagado">{(autor?.nome as string | undefined) ?? ""}</span>
        </div>
        <div className="flex flex-col gap-1 border-t border-ink pt-2">
          <span>Motorista / transportadora (ciente)</span>
          <span className="text-apagado">{ag?.motorista_nome ?? ""}</span>
        </div>
      </section>
      <p className="text-xs text-apagado">
        Documento gerado pelo AgendaDoca em {quando(new Date().toISOString())}. As fotos e horários foram registrados no momento do
        recebimento.
      </p>
    </main>
  );
}
