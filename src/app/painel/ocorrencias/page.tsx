import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { diaCurto, diaDoISO, hora } from "@/lib/datas";
import { SELECT_OCORRENCIA, SITUACAO_OCORRENCIA, type Ocorrencia, type SituacaoOcorrencia } from "@/lib/ocorrencias";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";

type Props = { searchParams: Promise<{ ver?: string; erro?: string }> };

export const metadata = { title: "Ocorrências · AgendaDoca" };

const FILTROS: { id: string; nome: string; status: SituacaoOcorrencia[] }[] = [
  { id: "abertas", nome: "Em aberto", status: ["rascunho", "pendente", "enviada"] },
  { id: "encerradas", nome: "Encerradas", status: ["encerrada", "cancelada"] },
];

export default async function Ocorrencias({ searchParams }: Props) {
  const { ver, erro } = await searchParams;
  const papel = await exigirPapel(["admin", "operador", "planejador"]);
  const filtro = FILTROS.find((f) => f.id === ver) ?? FILTROS[0];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ocorrencias")
    .select(`${SELECT_OCORRENCIA}, ocorrencia_itens(tipo), agendamentos(codigo)`)
    .in("status", filtro.status)
    .order("criado_em", { ascending: false })
    .limit(300);
  const lista = (data ?? []) as unknown as (Ocorrencia & {
    ocorrencia_itens: { tipo: string }[];
    agendamentos: { codigo: string } | null;
  })[];
  const registra = papel === "admin" || papel === "operador";

  return (
    <main className="flex max-w-4xl flex-col gap-5 p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-apagado">Falta, sobra, avaria e outras divergências no recebimento</span>
          <h1 className="text-3xl font-bold tracking-tight">Ocorrências</h1>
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

      {lista.length === 0 && !error && <p className="cartao p-6 text-center text-apagado">Nenhuma ocorrência aqui.</p>}

      <ul className="flex flex-col gap-2">
        {lista.map((o) => {
          const sit = SITUACAO_OCORRENCIA[o.status];
          const tipos = Array.from(new Set(o.ocorrencia_itens.map((i) => i.tipo)));
          return (
            <li key={o.id}>
              <Link href={`/painel/ocorrencias/${o.id}`} className="cartao flex flex-wrap items-center justify-between gap-3 p-4 hover:border-marca">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-mono text-sm text-apagado">
                    {o.codigo} · {diaCurto(diaDoISO(o.criado_em))} {hora(o.criado_em)}
                    {o.agendamentos?.codigo ? ` · ${o.agendamentos.codigo}` : ""}
                  </span>
                  <span className="font-semibold">{o.fornecedor ?? "Fornecedor a definir"}</span>
                  <span className="text-sm text-[#3A3F45]">
                    {o.ocorrencia_itens.length} {o.ocorrencia_itens.length === 1 ? "item" : "itens"}
                    {tipos.length ? ` · ${tipos.join(", ").replace(/_/g, " ")}` : ""}
                    {o.nota_fiscal ? ` · NF ${o.nota_fiscal}` : ""}
                  </span>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${sit.classe}`}>{sit.rotulo}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
