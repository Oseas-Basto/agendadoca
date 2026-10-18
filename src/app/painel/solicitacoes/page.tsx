import { AvisoErro } from "@/components/AvisoErro";
import { BotaoStatus } from "@/components/BotaoStatus";
import { ResumoNotas } from "@/components/ResumoNotas";
import { createClient } from "@/lib/supabase/server";
import { exigirPapel, podeDecidir } from "@/lib/papel";
import { diaCurto, diaDoISO, haQuanto, hora } from "@/lib/datas";
import { duracaoTexto, SELECT_AGENDAMENTO, type Agendamento } from "@/lib/tipos";
import { recusar } from "../actions";

type Props = { searchParams: Promise<{ erro?: string }> };

export const metadata = { title: "Solicitações · AgendaDoca" };

const ORIGEM = "/painel/solicitacoes";

export default async function Solicitacoes({ searchParams }: Props) {
  const { erro } = await searchParams;
  const supabase = await createClient();
  const decide = podeDecidir(await exigirPapel(["admin"]));
  const { data, error } = await supabase
    .from("agendamentos")
    .select(SELECT_AGENDAMENTO)
    .eq("status", "solicitado")
    .order("inicio");

  const pedidos = (data ?? []) as unknown as Agendamento[];

  return (
    <main className="flex max-w-4xl flex-col gap-6 p-4 sm:p-8">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-apagado">Pedidos que chegaram pelo link público</span>
        <h1 className="text-3xl font-bold tracking-tight">Solicitações pendentes</h1>
      </div>

      {!decide && pedidos.length > 0 && (
        <p className="rounded-lg bg-chao px-4 py-3 text-sm text-[#3A3F45]">
          Você pode consultar as solicitações. Quem aprova ou recusa é o administrador.
        </p>
      )}

      <AvisoErro mensagem={erro ?? (error ? "Não foi possível carregar as solicitações." : undefined)} />

      {pedidos.length === 0 && !error && (
        <p className="cartao p-6 text-center text-apagado">Nenhuma solicitação esperando. Tudo em dia.</p>
      )}

      {pedidos.map((p) => {
        const faltas = p.transportadoras?.faltas ?? 0;
        return (
          <article key={p.id} className="cartao flex flex-col gap-5 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <span className="font-mono text-sm text-apagado">
                  {p.codigo} · enviado {haQuanto(p.criado_em)}
                </span>
                <h2 className="text-2xl font-bold tracking-tight">{p.transportadoras?.nome ?? p.transportadora_nome ?? "Transportadora a informar"}</h2>
                <span className="text-[15px] text-[#3A3F45]">
                  {p.operacao === "descarga" ? "Descarga" : "Carga"}
                  {p.fornecedor ? ` · ${p.fornecedor}` : ""}
                </span>
              </div>
              <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-bold text-amber-900">Aguardando</span>
            </div>

            <dl className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
              {[
                ["Horário", `${diaCurto(diaDoISO(p.inicio))} · ${hora(p.inicio)}–${hora(p.fim)}`],
                ["Duração", duracaoTexto(Math.round((new Date(p.fim).getTime() - new Date(p.inicio).getTime()) / 60000))],
                ["Carga", `${p.tipos_carga?.nome ?? "—"}${p.qtd_paletes != null ? ` · ${p.qtd_paletes} pal.` : ""}`],
                ["Nota fiscal", p.nota_fiscal ?? "—"],
                ["Placa · motorista", `${p.placa ?? "—"} · ${p.motorista_nome ?? "—"}`],
              ].map(([rotulo, valor]) => (
                <div key={rotulo} className="rounded-lg bg-chao px-3.5 py-3">
                  <dt className="text-xs text-apagado">{rotulo}</dt>
                  <dd className="mt-0.5 font-semibold">{valor}</dd>
                </div>
              ))}
            </dl>

            <section aria-label="Notas fiscais" className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-apagado">Notas fiscais</h3>
              <ResumoNotas notas={p.notas_fiscais} />
            </section>

            <p className={`text-[15px] font-medium ${faltas >= 2 ? "text-red-800" : "text-green-800"}`}>
              {faltas === 0
                ? "✓ Transportadora sem faltas registradas."
                : `${faltas >= 2 ? "!" : "✓"} ${faltas} ${faltas === 1 ? "falta registrada" : "faltas registradas"}.`}
            </p>

            {decide && (
            <div className="flex flex-col gap-3 border-t border-[#ECEEEA] pt-4">
              <BotaoStatus
                id={p.id}
                status="confirmado"
                rotulo="Aprovar"
                origem={ORIGEM}
                classe="btn-marca min-h-12 w-full text-base sm:w-auto"
              />
              <details className="group">
                <summary className="btn-claro inline-flex cursor-pointer list-none">Recusar…</summary>
                <form action={recusar} className="mt-3 flex flex-col gap-3 rounded-xl border border-orange-200 bg-marca-claro p-4">
                  <input type="hidden" name="id" value={p.id} />
                  <input type="hidden" name="origem" value={ORIGEM} />
                  <label className="rotulo">
                    Motivo e sugestão de horário (vai na mensagem)
                    <input
                      name="motivo"
                      className="campo"
                      maxLength={300}
                      placeholder="Ex.: horário lotado. Temos vaga amanhã às 08:00."
                    />
                  </label>
                  <button type="submit" className="btn-escuro self-start">
                    Enviar recusa
                  </button>
                </form>
              </details>
            </div>
            )}
          </article>
        );
      })}
    </main>
  );
}
