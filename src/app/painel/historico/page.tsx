import Link from "next/link";
import { diaCurto, diaDoISO, diaValido, hojeISO, hora, somarDias } from "@/lib/datas";
import { lerHistorico, TIPOS_REGISTRO } from "@/lib/historico";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { duracaoTexto } from "@/lib/tipos";

type Props = { searchParams: Promise<{ de?: string; ate?: string; q?: string; filtro?: string }> };

export const metadata = { title: "Histórico da portaria · AgendaDoca" };

const FILTROS = [
  ["todos", "Todos"],
  ["agendados", "Agendados"],
  ["avulsos", "Sem agendamento"],
] as const;

export default async function Historico({ searchParams }: Props) {
  const params = await searchParams;
  await exigirPapel(["portaria", "admin"]);
  const hoje = hojeISO();
  let de = diaValido(params.de) ? params.de : hoje;
  let ate = diaValido(params.ate) ? params.ate : de;
  if (ate < de) [de, ate] = [ate, de];
  if (ate > somarDias(de, 31)) ate = somarDias(de, 31); // até 32 dias por consulta
  const filtro = (FILTROS.find(([v]) => v === params.filtro)?.[0] ?? "todos") as "todos" | "agendados" | "avulsos";
  const busca = (params.q ?? "").slice(0, 60);

  const supabase = await createClient();
  const registros = await lerHistorico(supabase, de, ate, busca, filtro);

  // Fotos: links temporários (1 h) só para quem pode ver
  const caminhos = registros.map((r) => r.foto).filter((f): f is string => !!f);
  const urls = new Map<string, string>();
  if (caminhos.length) {
    const { data } = await supabase.storage.from("fotos").createSignedUrls(caminhos.slice(0, 300), 3600);
    (data ?? []).forEach((d) => d.path && d.signedUrl && urls.set(d.path, d.signedUrl));
  }

  const qs = new URLSearchParams({ de, ate, filtro, ...(busca ? { q: busca } : {}) }).toString();
  const dentro = registros.filter((r) => r.origem !== "antecipada" && !r.saida).length;

  return (
    <main className="flex max-w-5xl flex-col gap-5 p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-apagado">Entradas e saídas registradas na portaria</span>
          <h1 className="text-3xl font-bold tracking-tight">Histórico</h1>
        </div>
        <a href={`/painel/historico/csv?${qs}`} className="btn-claro min-h-12">
          Baixar planilha (CSV)
        </a>
      </div>

      <form className="cartao grid grid-cols-2 gap-3 p-4 sm:grid-cols-[1fr_1fr_2fr_auto]" role="search">
        <label className="rotulo text-sm">
          De
          <input type="date" name="de" defaultValue={de} max={hoje} className="campo font-mono" />
        </label>
        <label className="rotulo text-sm">
          Até
          <input type="date" name="ate" defaultValue={ate} max={hoje} className="campo font-mono" />
        </label>
        <label className="rotulo col-span-2 text-sm sm:col-span-1">
          Placa, nome, empresa ou código
          <input type="search" name="q" defaultValue={busca} className="campo" />
        </label>
        <input type="hidden" name="filtro" value={filtro} />
        <button className="btn-escuro col-span-2 min-h-12 self-end sm:col-span-1">Buscar</button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Tipo" className="flex flex-wrap gap-2">
          {FILTROS.map(([v, nome]) => (
            <Link
              key={v}
              href={`/painel/historico?${new URLSearchParams({ de, ate, filtro: v, ...(busca ? { q: busca } : {}) })}`}
              aria-current={filtro === v ? "page" : undefined}
              className={`btn text-sm ${filtro === v ? "bg-marca text-white" : "border border-linha bg-white text-ink"}`}
            >
              {nome}
            </Link>
          ))}
        </div>
        <span className="text-sm text-apagado">
          {registros.length} {registros.length === 1 ? "registro" : "registros"}
          {dentro ? ` · ${dentro} ainda dentro` : ""}
        </span>
      </div>

      {registros.length === 0 && <p className="cartao p-6 text-center text-apagado">Nenhum registro nesse período.</p>}

      <ul className="flex flex-col gap-2">
        {registros.map((r) => {
          const url = r.foto ? urls.get(r.foto) : undefined;
          const minutos = r.saida ? Math.round((new Date(r.saida).getTime() - new Date(r.entrada).getTime()) / 60000) : null;
          return (
            <li key={`${r.origem}-${r.id}`} className="cartao flex gap-3 p-3">
              {url ? (
                <a href={url} target="_blank" rel="noreferrer" className="shrink-0" title="Abrir foto">
                  <img src={url} alt={`Foto de ${r.pessoa ?? "pessoa"}`} className="h-16 w-16 rounded-lg object-cover" loading="lazy" />
                </a>
              ) : (
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-chao text-xs text-apagado">sem foto</span>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className="font-mono text-base font-semibold">{r.placa ?? "—"}</span>
                  <span className="rounded-full bg-chao px-2 py-0.5 text-xs font-semibold">{TIPOS_REGISTRO[r.tipo] ?? r.tipo}</span>
                  {r.codigo && <span className="font-mono text-xs text-apagado">{r.codigo}</span>}
                </div>
                <span className="font-semibold [overflow-wrap:anywhere]">
                  {r.pessoa ?? "—"}
                  {r.empresa ? <span className="font-normal text-apagado"> · {r.empresa}</span> : null}
                </span>
                <span className="text-apagado">
                  {de !== ate ? `${diaCurto(diaDoISO(r.entrada))} · ` : ""}
                  {r.origem === "antecipada" ? (
                    <>Chegou {hora(r.entrada)}{r.detalhe ? ` · ${r.detalhe}` : ""}</>
                  ) : (
                    <>
                      Entrou {hora(r.entrada)}
                      {r.saida ? ` · saiu ${hora(r.saida)} (${duracaoTexto(minutos ?? 0)})` : " · ainda dentro"}
                      {r.destino ? ` · ${r.origem === "agendamento" ? "" : "para "}${r.destino}` : ""}
                    </>
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
