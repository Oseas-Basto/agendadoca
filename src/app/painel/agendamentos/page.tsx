import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { SeloPrioridade } from "@/components/SeloPrioridade";
import { StatusPill } from "@/components/StatusPill";
import { diaCurto, diaDoISO, hojeISO, hora, limitesDoDia } from "@/lib/datas";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { nomeTransportadora, type Agendamento, SELECT_AGENDAMENTO } from "@/lib/tipos";
import { cancelarAgendamento } from "./actions";

type Props = { searchParams: Promise<{ ok?: string; erro?: string; ver?: string }> };

export const metadata = { title: "Agendamentos · AgendaDoca" };

export default async function Agendamentos({ searchParams }: Props) {
  const { ok, erro, ver } = await searchParams;
  const papel = await exigirPapel(["admin", "planejador"]);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const anteriores = ver === "anteriores";
  const { de } = limitesDoDia(hojeISO());
  let consulta = supabase.from("agendamentos").select(SELECT_AGENDAMENTO);
  consulta = anteriores
    ? consulta.lt("inicio", de).order("inicio", { ascending: false })
    : consulta.gte("inicio", de).order("inicio");
  // O planejador só recebe os dos fornecedores dele (o banco filtra)
  const { data, error } = await consulta.limit(200);
  const lista = (data ?? []) as unknown as Agendamento[];

  // Agrupa por dia
  const porDia = new Map<string, Agendamento[]>();
  for (const a of lista) {
    const d = diaDoISO(a.inicio);
    porDia.set(d, [...(porDia.get(d) ?? []), a]);
  }

  return (
    <main className="flex max-w-4xl flex-col gap-6 p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-apagado">
            {papel === "planejador" ? "Dos fornecedores sob sua responsabilidade" : "Todos os fornecedores"}
          </span>
          <h1 className="text-3xl font-bold tracking-tight">{papel === "planejador" ? "Meus agendamentos" : "Agendamentos"}</h1>
        </div>
        <Link href="/painel/agendamentos/novo" className="btn-marca min-h-12">
          + Novo agendamento
        </Link>
      </div>

      {ok && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
          {ok}
        </p>
      )}
      <AvisoErro mensagem={erro ?? (error ? "Não foi possível carregar os agendamentos." : undefined)} />

      <div role="group" aria-label="Período" className="flex gap-2">
        <Link
          href="/painel/agendamentos"
          aria-current={!anteriores ? "page" : undefined}
          className={`btn text-sm ${!anteriores ? "bg-marca text-white" : "border border-linha bg-white text-ink"}`}
        >
          Próximos
        </Link>
        <Link
          href="/painel/agendamentos?ver=anteriores"
          aria-current={anteriores ? "page" : undefined}
          className={`btn text-sm ${anteriores ? "bg-marca text-white" : "border border-linha bg-white text-ink"}`}
        >
          Anteriores
        </Link>
      </div>

      {lista.length === 0 && !error && (
        <p className="cartao p-6 text-center text-apagado">
          {anteriores ? "Nenhum agendamento anterior." : "Nenhum agendamento pela frente."}
        </p>
      )}

      {[...porDia.entries()].map(([dia, itens]) => (
        <section key={dia} className="flex flex-col gap-2" aria-label={diaCurto(dia)}>
          <h2 className="border-b-2 border-ink pb-1 text-lg font-semibold">{diaCurto(dia)}</h2>
          {itens.map((a) => {
            const meu = a.criado_por === user?.id;
            // O planejador só enxerga os agendamentos dos fornecedores dele (ou os que criou): pode mexer em todos.
            const editavel = (papel === "admin" || papel === "planejador") && (a.status === "solicitado" || a.status === "confirmado");
            return (
              <article key={a.id} className="cartao flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-mono text-sm text-apagado">
                    {hora(a.inicio)}–{hora(a.fim)} · {a.codigo}
                    {meu ? " · criado por você" : a.origem === "link" ? " · pedido do fornecedor" : " · criado pelo armazém"}
                  </span>
                  <span className="font-semibold">{a.fornecedor ?? "—"}</span>
                  <span className="text-sm text-[#3A3F45]">
                    {a.operacao === "descarga" ? "Entrega" : "Retirada"}
                    {a.tipos_carga?.nome ? ` · ${a.tipos_carga.nome}` : ""}
                    {a.qtd_paletes != null ? ` · ${a.qtd_paletes} paletes` : ""}
                    {nomeTransportadora(a) ? ` · ${nomeTransportadora(a)}` : ""}
                  </span>
                  {a.observacao && <span className="text-sm text-apagado">{a.observacao}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SeloPrioridade prioritaria={a.prioritaria} />
                  <StatusPill status={a.status} />
                  {(papel === "admin" || papel === "planejador") && a.fornecedor && (
                    <Link href={`/painel/agendamentos/${a.id}/copiar`} className="btn-claro text-sm" title="Repetir este agendamento em outros dias">
                      Copiar…
                    </Link>
                  )}
                  {editavel && (
                    <>
                      <Link href={`/painel/agendamentos/${a.id}`} className="btn-claro text-sm">
                        Editar
                      </Link>
                      <details className="relative">
                        <summary className="btn cursor-pointer list-none border border-red-700 bg-white text-sm text-red-800 hover:bg-red-50">
                          Cancelar…
                        </summary>
                        <form
                          action={cancelarAgendamento}
                          className="absolute right-0 z-10 mt-2 flex w-56 flex-col gap-2 rounded-xl border border-linha bg-white p-3 shadow-lg"
                        >
                          <input type="hidden" name="id" value={a.id} />
                          <span className="text-sm">Cancelar {a.codigo}? O horário fica livre.</span>
                          <BotaoEnviar classe="btn bg-red-700 text-sm text-white" pendente="Cancelando…">
                            Sim, cancelar
                          </BotaoEnviar>
                        </form>
                      </details>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      ))}
    </main>
  );
}
