"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { diaCurto, hojeISO, somarDias } from "@/lib/datas";

type Resultado = { dia: string; codigo?: string; erro?: string };
const SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

function primeiroDoMes(dia: string) {
  return `${dia.slice(0, 8)}01`;
}
function proximoMes(primeiro: string, n: number) {
  const [a, m] = primeiro.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}
function diasNoMes(primeiro: string) {
  const [a, m] = primeiro.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}

/** Calendário para escolher os dias em que o agendamento se repete (mesmo horário). */
export function CalendarioCopia({ agendamentoId, diaOriginal }: { agendamentoId: string; diaOriginal: string }) {
  const supabase = useMemo(() => createClient(), []);
  const hoje = hojeISO();
  const [mes, setMes] = useState(primeiroDoMes(hoje));
  const [livres, setLivres] = useState<Map<string, boolean>>(new Map());
  const [carregando, setCarregando] = useState(false);
  const [escolhidos, setEscolhidos] = useState<Set<string>>(new Set());
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<Resultado[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const total = diasNoMes(mes);
  const ultimo = somarDias(mes, total - 1);

  useEffect(() => {
    let cancelado = false;
    setCarregando(true);
    supabase
      .rpc("dias_para_copiar", { p_agendamento: agendamentoId, p_de: mes, p_ate: ultimo })
      .then(({ data }) => {
        if (cancelado) return;
        const mapa = new Map<string, boolean>();
        ((data as { dia: string; livre: boolean }[] | null) ?? []).forEach((d) => mapa.set(d.dia, d.livre));
        setLivres(mapa);
        setCarregando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [supabase, agendamentoId, mes, ultimo, resultado]);

  const alternar = (dia: string) =>
    setEscolhidos((s) => {
      const n = new Set(s);
      if (n.has(dia)) n.delete(dia);
      else if (n.size < 62) n.add(dia);
      return n;
    });

  // Atalho: todos os dias livres do mês com o mesmo dia da semana / todos os dias úteis livres
  const marcarTodos = (filtro: (dowSemana: number) => boolean) =>
    setEscolhidos((s) => {
      const n = new Set(s);
      for (let i = 0; i < total; i++) {
        const dia = somarDias(mes, i);
        const dow = new Date(`${dia}T12:00:00Z`).getUTCDay();
        if (livres.get(dia) && filtro(dow) && n.size < 62) n.add(dia);
      }
      return n;
    });

  async function copiar() {
    setErro(null);
    setEnviando(true);
    const { data, error } = await supabase.rpc("copiar_agendamento", {
      p_agendamento: agendamentoId,
      p_dias: Array.from(escolhidos).sort(),
    });
    setEnviando(false);
    if (error) return setErro(error.message);
    setResultado((data as Resultado[]) ?? []);
    setEscolhidos(new Set());
  }

  const [ano, mesNum] = mes.split("-").map(Number);
  const deslocamento = new Date(`${mes}T12:00:00Z`).getUTCDay();
  const dowOriginal = new Date(`${diaOriginal}T12:00:00Z`).getUTCDay();

  return (
    <div className="flex flex-col gap-4">
      {resultado && (
        <div className="cartao flex flex-col gap-2 p-4" role="status">
          <span className="font-semibold">
            {resultado.filter((r) => r.codigo).length} agendamento(s) criado(s)
            {resultado.some((r) => r.erro) ? `, ${resultado.filter((r) => r.erro).length} não` : ""}
          </span>
          <ul className="flex flex-col gap-1 text-sm">
            {resultado.map((r) => (
              <li key={r.dia} className={r.erro ? "text-red-800" : "text-green-900"}>
                {diaCurto(r.dia)}: {r.codigo ? `✓ ${r.codigo}` : `✗ ${r.erro}`}
              </li>
            ))}
          </ul>
          <Link href="/painel/agendamentos" className="btn-claro self-start text-sm">
            Ver agendamentos
          </Link>
        </div>
      )}

      <div className="cartao flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            className="btn-claro min-h-10 px-3"
            disabled={mes <= primeiroDoMes(hoje)}
            onClick={() => setMes(proximoMes(mes, -1))}
            aria-label="Mês anterior"
          >
            ‹
          </button>
          <span className="font-semibold capitalize">
            {MESES[mesNum - 1]} {ano}
          </span>
          <button
            type="button"
            className="btn-claro min-h-10 px-3"
            disabled={mes >= primeiroDoMes(somarDias(hoje, 110))}
            onClick={() => setMes(proximoMes(mes, 1))}
            aria-label="Próximo mês"
          >
            ›
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-apagado">
          {SEMANA.map((s) => (
            <span key={s}>{s}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: deslocamento }).map((_, i) => (
            <span key={`v${i}`} />
          ))}
          {Array.from({ length: total }).map((_, i) => {
            const dia = somarDias(mes, i);
            const livre = livres.get(dia) === true;
            const marcado = escolhidos.has(dia);
            const original = dia === diaOriginal;
            return (
              <button
                key={dia}
                type="button"
                disabled={!livre || carregando}
                aria-pressed={marcado}
                onClick={() => alternar(dia)}
                title={original ? "Dia do agendamento original" : livre ? "Horário livre" : "Indisponível"}
                className={`flex aspect-square min-h-10 items-center justify-center rounded-lg text-sm font-semibold ${
                  marcado
                    ? "bg-marca text-white"
                    : livre
                      ? "border border-[#BCC9D4] bg-white hover:border-marca"
                      : original
                        ? "border-2 border-ink bg-chao text-ink"
                        : "bg-chao text-[#B4B9BE]"
                }`}
              >
                {Number(dia.slice(8, 10))}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <button type="button" className="btn-claro min-h-10 text-sm" onClick={() => marcarTodos((d) => d >= 1 && d <= 5)}>
            Marcar dias úteis livres
          </button>
          <button type="button" className="btn-claro min-h-10 text-sm" onClick={() => marcarTodos((d) => d === dowOriginal)}>
            Marcar toda {SEMANA[dowOriginal].toLowerCase()}
          </button>
          {escolhidos.size > 0 && (
            <button type="button" className="btn-claro min-h-10 text-sm" onClick={() => setEscolhidos(new Set())}>
              Limpar
            </button>
          )}
        </div>
        <p className="text-xs text-apagado">
          Dias em cinza não têm o horário livre (lotado, fechado ou já passou). O dia com contorno é o do agendamento original.
        </p>
      </div>

      {erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {erro}
        </p>
      )}
      <button type="button" disabled={!escolhidos.size || enviando} onClick={copiar} className="btn-marca min-h-12">
        {enviando
          ? "Copiando…"
          : escolhidos.size
            ? `Copiar para ${escolhidos.size} ${escolhidos.size === 1 ? "dia" : "dias"}`
            : "Escolha os dias no calendário"}
      </button>
    </div>
  );
}
