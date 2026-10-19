import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { BarrasHorizontais, Colunas } from "@/components/Barras";
import { diaCurto, diaValido, hojeISO, somarDias } from "@/lib/datas";
import { TIPOS_OCORRENCIA } from "@/lib/ocorrencias";
import { estatistica, INTERVALOS, lerRecebimentos } from "@/lib/kpis-recebimento";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { duracaoTexto } from "@/lib/tipos";

type Props = { searchParams: Promise<{ de?: string; ate?: string }> };

export const metadata = { title: "Indicadores · AgendaDoca" };

type Dados = {
  limite_espera_min: number;
  tolerancia_min: number;
  resumo: {
    total: number;
    cancelados: number;
    no_show: number;
    atendidos: number;
    no_horario: number;
    atrasados: number;
    concluidos: number;
    prioritarios: number;
    espera_media: number | null;
    doca_media: number | null;
    permanencia_media: number | null;
    permanencia_p90: number | null;
    estadia_excedida: number;
    paletes: number;
  };
  por_dia: { dia: string; total: number; atendidos: number; no_show: number }[];
  por_hora: { hora: number; agendados: number; chegadas: number }[];
  fornecedores: {
    fornecedor: string;
    total: number;
    no_show: number;
    atrasados: number;
    atendidos: number;
    permanencia_media: number | null;
    ocorrencias: number;
  }[];
  ocorrencias: { total: number; por_tipo: { tipo: string; quantidade: number }[] };
  entradas: { total: number; veiculos: number; entregas: number; visitantes: number };
};

const PERIODOS = [
  [7, "7 dias"],
  [30, "30 dias"],
  [90, "90 dias"],
] as const;

function pct(parte: number, todo: number): string {
  return todo > 0 ? `${Math.round((parte / todo) * 100)}%` : "—";
}

function Indicador({ rotulo, valor, detalhe, alerta }: { rotulo: string; valor: string; detalhe?: string; alerta?: boolean }) {
  return (
    <div className={`cartao flex flex-col gap-1 p-4 ${alerta ? "border-l-4 border-l-red-700" : ""}`}>
      <span className="text-sm text-apagado">{rotulo}</span>
      <span className="text-3xl font-semibold tracking-tight">{valor}</span>
      {detalhe && <span className="text-xs text-apagado">{detalhe}</span>}
    </div>
  );
}

export default async function Indicadores({ searchParams }: Props) {
  const params = await searchParams;
  const papel = await exigirPapel(["admin", "planejador"]);
  const hoje = hojeISO();
  let ate = diaValido(params.ate) ? params.ate : hoje;
  let de = diaValido(params.de) ? params.de : somarDias(ate, -29);
  if (ate < de) [de, ate] = [ate, de];
  if (de < somarDias(ate, -366)) de = somarDias(ate, -366);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("indicadores", { p_de: de, p_ate: ate });
  const d = data as Dados | null;
  const recebimentos = await lerRecebimentos(supabase, de, ate);
  const tempos = INTERVALOS.map((i) => ({ ...i, est: estatistica(recebimentos.map((l) => i.calc(l))) }));
  const r = d?.resumo;
  const naoCompareceu = r ? r.no_show : 0;
  const base = r ? r.no_show + r.atendidos : 0;

  return (
    <main className="flex max-w-6xl flex-col gap-6 p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-apagado">
            {diaCurto(de)} a {diaCurto(ate)}
            {papel === "planejador" ? " · seus fornecedores" : ""}
          </span>
          <h1 className="text-3xl font-bold tracking-tight">Indicadores</h1>
        </div>
        <a href={`/painel/indicadores/csv?de=${de}&ate=${ate}`} className="btn-claro min-h-12">
          Baixar agendamentos (CSV)
        </a>
        <a href={`/painel/indicadores/recebimento?de=${de}&ate=${ate}`} className="btn-claro min-h-12">
          Baixar recebimento (CSV)
        </a>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        {PERIODOS.map(([dias, nome]) => (
          <Link
            key={dias}
            href={`/painel/indicadores?de=${somarDias(hoje, -(dias - 1))}&ate=${hoje}`}
            className={`btn text-sm ${de === somarDias(hoje, -(dias - 1)) && ate === hoje ? "bg-marca text-white" : "border border-linha bg-white text-ink"}`}
          >
            {nome}
          </Link>
        ))}
        <form className="flex flex-wrap items-end gap-2">
          <label className="rotulo text-xs">
            De
            <input type="date" name="de" defaultValue={de} className="campo min-h-10 font-mono" />
          </label>
          <label className="rotulo text-xs">
            Até
            <input type="date" name="ate" defaultValue={ate} className="campo min-h-10 font-mono" />
          </label>
          <button className="btn-escuro min-h-10 text-sm">Ver</button>
        </form>
      </div>

      <AvisoErro mensagem={error ? "Não foi possível calcular os indicadores." : undefined} />

      {r && d && (
        <>
          <section aria-label="Resumo" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Indicador rotulo="Agendamentos" valor={String(r.total)} detalhe={`${r.atendidos} atendidos · ${r.cancelados} cancelados`} />
            <Indicador
              rotulo="Pontualidade"
              valor={pct(r.no_horario, r.atendidos)}
              detalhe={`chegaram até ${d.tolerancia_min} min do horário · ${r.atrasados} atrasados`}
            />
            <Indicador
              rotulo="Não compareceram"
              valor={pct(naoCompareceu, base)}
              detalhe={`${naoCompareceu} de ${base} esperados`}
              alerta={base > 0 && naoCompareceu / base > 0.1}
            />
            <Indicador
              rotulo="Estadia excedida"
              valor={String(r.estadia_excedida)}
              detalhe={`mais de ${duracaoTexto(d.limite_espera_min)} desde a chegada`}
              alerta={r.estadia_excedida > 0}
            />
            <Indicador rotulo="Espera no pátio (média)" valor={r.espera_media != null ? duracaoTexto(r.espera_media) : "—"} detalhe="da chegada até a doca" />
            <Indicador rotulo="Tempo na doca (média)" valor={r.doca_media != null ? duracaoTexto(r.doca_media) : "—"} detalhe="da chamada até liberar a doca" />
            <Indicador
              rotulo="Permanência total (média)"
              valor={r.permanencia_media != null ? duracaoTexto(r.permanencia_media) : "—"}
              detalhe={r.permanencia_p90 != null ? `9 em cada 10 saem em até ${duracaoTexto(r.permanencia_p90)}` : "da chegada até a saída"}
            />
            <Indicador
              rotulo="Ocorrências"
              valor={String(d.ocorrencias.total)}
              detalhe={`${r.paletes} paletes recebidos/expedidos`}
            />
          </section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Colunas
              titulo="Agendamentos por dia"
              dados={d.por_dia.map((x) => ({ rotulo: x.dia.slice(8, 10), dica: diaCurto(x.dia), valor: x.total }))}
            />
            <Colunas
              titulo="Agendamentos por hora do dia (ocupação)"
              dados={d.por_hora.map((x) => ({ rotulo: `${x.hora}h`, dica: `${x.hora}h–${x.hora + 1}h`, valor: x.agendados }))}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <BarrasHorizontais
              titulo="Itens de ocorrência por tipo"
              dados={d.ocorrencias.por_tipo.map((x) => ({ rotulo: TIPOS_OCORRENCIA[x.tipo] ?? x.tipo, valor: x.quantidade }))}
            />
            {papel === "admin" && (
              <div className="cartao flex flex-col gap-2 p-4">
                <span className="font-semibold">Entradas sem agendamento</span>
                <span className="text-3xl font-semibold">{d.entradas.total}</span>
                <span className="text-sm text-apagado">
                  {d.entradas.veiculos} veículos · {d.entradas.entregas} entregas · {d.entradas.visitantes} visitantes
                </span>
              </div>
            )}
          </div>

          <section className="flex flex-col gap-2" aria-labelledby="tempos">
            <h2 id="tempos" className="text-lg font-semibold">
              Tempos do recebimento · {recebimentos.length} {recebimentos.length === 1 ? "descarga" : "descargas"}
            </h2>
            <div className="cartao overflow-x-auto p-0">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b-2 border-ink text-left">
                    <th className="px-3 py-2">Etapa</th>
                    <th className="px-3 py-2 text-right">Cargas</th>
                    <th className="px-3 py-2 text-right">Média</th>
                    <th className="px-3 py-2 text-right">Mediana</th>
                    <th className="px-3 py-2 text-right">9 em 10 até</th>
                  </tr>
                </thead>
                <tbody>
                  {tempos.map((t) => (
                    <tr key={t.id} className="border-b border-linha">
                      <td className="px-3 py-2">
                        <span className="font-medium">{t.rotulo}</span>
                        <span className="block text-xs text-apagado">{t.dica}</span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{t.est.n}</td>
                      <td className="px-3 py-2 text-right font-mono">{t.est.media != null ? duracaoTexto(t.est.media) : "—"}</td>
                      <td className="px-3 py-2 text-right font-mono">{t.est.mediana != null ? duracaoTexto(t.est.mediana) : "—"}</td>
                      <td className="px-3 py-2 text-right font-mono">{t.est.p90 != null ? duracaoTexto(t.est.p90) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-apagado">Calculado com os horários carimbados no protocolo de recebimento. Etapas sem registro não entram na conta.</p>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">Fornecedores</h2>
            <div className="cartao overflow-x-auto p-0">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b-2 border-ink text-left">
                    <th className="px-3 py-2">Fornecedor</th>
                    <th className="px-3 py-2 text-right">Agendados</th>
                    <th className="px-3 py-2 text-right">Não compareceu</th>
                    <th className="px-3 py-2 text-right">Atrasos</th>
                    <th className="px-3 py-2 text-right">Permanência média</th>
                    <th className="px-3 py-2 text-right">Ocorrências</th>
                  </tr>
                </thead>
                <tbody>
                  {d.fornecedores.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-apagado">
                        Sem agendamentos no período.
                      </td>
                    </tr>
                  )}
                  {d.fornecedores.map((f) => (
                    <tr key={f.fornecedor} className="border-b border-linha">
                      <td className="px-3 py-2 font-medium">{f.fornecedor}</td>
                      <td className="px-3 py-2 text-right font-mono">{f.total}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {f.no_show}
                        {f.no_show > 0 ? <span className="text-apagado"> ({pct(f.no_show, f.no_show + f.atendidos)})</span> : null}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{f.atrasados}</td>
                      <td className="px-3 py-2 text-right font-mono">
                        {f.permanencia_media != null ? duracaoTexto(f.permanencia_media) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">{f.ocorrencias}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </main>
  );
}
