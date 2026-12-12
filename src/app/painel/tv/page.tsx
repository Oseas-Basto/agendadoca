import { AutoAtualizar } from "@/components/AutoAtualizar";
import { TelaCheia } from "@/components/TelaCheia";
import { hora } from "@/lib/datas";
import { exigirPapel } from "@/lib/papel";
import { haTempo, lerPatio } from "@/lib/patio";
import { tempoRestanteEstadia, textoTempoEstadia } from "@/lib/estadia";
import { createClient } from "@/lib/supabase/server";
import { nomeTransportadora, SELECT_AGENDAMENTO, type Agendamento } from "@/lib/tipos";

export const metadata = { title: "Painel de TV · AgendaDoca" };

/**
 * Tela para a TV da portaria/pátio: quem foi chamado para qual doca, quem espera e os próximos.
 * Na fila de aguardando mostra fornecedor, motorista e placa (pedido do Oséas em 12/12/2026);
 * telefone nunca aparece. O rótulo da empresa é o fornecedor; a transportadora só aparece
 * quando o agendamento não tem fornecedor (pedido do Oséas em 12/12/2026).
 */
export default async function PainelTV() {
  await exigirPapel(["admin", "operador", "portaria"]);
  const supabase = await createClient();
  const agora = new Date();
  const [patio, { data: proximosData }, { data: unidade }] = await Promise.all([
    lerPatio(supabase),
    supabase
      .from("agendamentos")
      .select(SELECT_AGENDAMENTO)
      .eq("status", "confirmado")
      .gte("inicio", new Date(agora.getTime() - 30 * 60000).toISOString())
      .lt("inicio", new Date(agora.getTime() + 3 * 3600000).toISOString())
      .order("inicio")
      .limit(8),
    supabase.from("unidades").select("limite_espera_min").order("criado_em").limit(1).maybeSingle(),
  ]);
  // Limite de espera no pátio (Lei 11.442/2007, art. 11 §5º: 5 h); padrão 300 min.
  const limiteMin = (unidade?.limite_espera_min as number | undefined) ?? 300;
  const proximos = (proximosData ?? []) as unknown as Agendamento[];

  // Chamados: quem está na doca, do chamado mais recente para o mais antigo
  const chamados = patio.docas
    .map((d) => {
      const s = patio.situacao.get(d.id);
      return s?.tipo === "ocupada" ? { doca: d.nome, a: s.agendamento, desde: s.desde } : null;
    })
    .filter((x): x is { doca: string; a: Agendamento; desde: string | null } => !!x)
    .sort((x, y) => (y.desde ?? "").localeCompare(x.desde ?? ""));

  return (
    <main id="painel-tv" className="flex min-h-screen flex-col gap-6 bg-[#0B0D0F] p-6 text-white sm:p-10">
      <AutoAtualizar segundos={15} />
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-bold sm:text-4xl">Chamada de veículos</h1>
        <div className="flex items-center gap-4">
          <span className="font-mono text-3xl tabular-nums sm:text-4xl">{hora(agora.toISOString())}</span>
          <TelaCheia />
        </div>
      </div>

      <section aria-labelledby="tv-chamados" className="flex flex-col gap-3">
        <h2 id="tv-chamados" className="text-xl font-semibold uppercase tracking-widest text-gelo">
          Dirija-se à doca
        </h2>
        {chamados.length === 0 ? (
          <p className="text-2xl text-white/50">Nenhum veículo chamado agora.</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {chamados.map(({ doca, a, desde }, i) => {
              const estadia = a.chegou_em ? tempoRestanteEstadia(a.chegou_em, limiteMin, agora.getTime()) : null;
              const critico = estadia !== null && estadia.restanteMin <= 60;
              return (
                <div
                  key={a.id}
                  className={`flex items-center justify-between gap-4 rounded-2xl px-6 py-5 ${
                    i === 0 ? "bg-gelo text-black" : "bg-white/10"
                  }`}
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="font-mono text-5xl font-bold tracking-wider sm:text-6xl">{a.placa ?? "—"}</span>
                    <span className={`truncate text-lg ${i === 0 ? "text-black/70" : "text-white/60"}`}>
                      {a.fornecedor || nomeTransportadora(a) || ""}
                      {desde ? ` · chamado ${haTempo(desde)}` : ""}
                    </span>
                    {critico && (
                      <span
                        className={`mt-2 w-fit rounded-full px-3 py-1 text-base font-bold ${
                          estadia?.excedido ? "bg-red-600 text-white" : "bg-amber-400 text-black"
                        }`}
                      >
                        ◷ Estadia · {textoTempoEstadia(a.chegou_em, limiteMin, agora.getTime())}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 text-right text-4xl font-bold sm:text-5xl">→ {doca}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section aria-labelledby="tv-fila" className="flex flex-col gap-3">
          <h2 id="tv-fila" className="text-xl font-semibold uppercase tracking-widest text-purple-300">
            Aguardando no pátio · {patio.fila.length}
          </h2>
          {patio.fila.length === 0 ? (
            <p className="text-xl text-white/50">Ninguém aguardando.</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {patio.fila.slice(0, 10).map(({ agendamento: a, chegada }, i) => {
                const estadia = a.chegou_em
                  ? tempoRestanteEstadia(a.chegou_em, limiteMin, agora.getTime())
                  : null;
                const critico = estadia !== null && estadia.restanteMin <= 60;
                return (
                  <li key={a.id} className="flex flex-col gap-1 rounded-xl bg-white/5 px-5 py-3 text-2xl">
                    <span className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-3">
                        <span className="w-8 text-white/40">{i + 1}º</span>
                        <span className="font-mono font-bold">{a.placa ?? "—"}</span>
                        {a.prioritaria && <span className="rounded-full bg-red-600 px-3 py-0.5 text-base font-bold">Prioridade</span>}
                        {critico && (
                          <span
                            className={`rounded-full px-3 py-0.5 text-base font-bold ${
                              estadia?.excedido ? "bg-red-600 text-white" : "bg-amber-400 text-black"
                            }`}
                          >
                            ◷ {textoTempoEstadia(a.chegou_em, limiteMin, agora.getTime())}
                          </span>
                        )}
                      </span>
                      <span className="text-lg text-white/60">{chegada ? haTempo(chegada) : ""}</span>
                    </span>
                    {(a.fornecedor || a.motorista_nome) && (
                      <span className="flex min-w-0 flex-wrap gap-x-5 pl-11 text-lg text-white/70">
                        {a.fornecedor && (
                          <span className="min-w-0 truncate">
                            <span className="text-white/40">Fornecedor</span> {a.fornecedor}
                          </span>
                        )}
                        {a.motorista_nome && (
                          <span className="min-w-0 truncate">
                            <span className="text-white/40">Motorista</span> {a.motorista_nome}
                          </span>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <section aria-labelledby="tv-proximos" className="flex flex-col gap-3">
          <h2 id="tv-proximos" className="text-xl font-semibold uppercase tracking-widest text-sky-300">
            Próximos agendados
          </h2>
          {proximos.length === 0 ? (
            <p className="text-xl text-white/50">Nenhum agendamento nas próximas 3 horas.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {proximos.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-5 py-3 text-2xl">
                  <span className="font-mono tabular-nums">{hora(a.inicio)}</span>
                  <span className="min-w-0 flex-1 truncate px-3 text-lg text-white/70">
                    {a.fornecedor || nomeTransportadora(a) || ""}
                  </span>
                  <span className="font-mono font-bold">{a.placa ?? ""}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
