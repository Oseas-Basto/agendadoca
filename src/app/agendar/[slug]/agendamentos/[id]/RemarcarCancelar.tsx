"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { diaDoISO, hojeISO, hora } from "@/lib/datas";
import { feriadoNacional } from "@/lib/feriados";
import type { Horario } from "@/lib/tipos";

type Props = {
  slug: string;
  agendamentoId: string;
  inicio: string;
  qtdPaletes: number | null;
  aprovacaoAutomatica: boolean;
};

/** Fornecedor remarca (novo dia/horário) ou cancela o próprio agendamento antes do horário. */
export function RemarcarCancelar({ slug, agendamentoId, inicio, qtdPaletes, aprovacaoAutomatica }: Props) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [modo, setModo] = useState<"fechado" | "remarcar" | "cancelar">("fechado");
  const [dia, setDia] = useState(diaDoISO(inicio));
  const [paletes, setPaletes] = useState(qtdPaletes ? String(qtdPaletes) : "");
  const [horarios, setHorarios] = useState<Horario[] | null>(null);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const qtd = paletes === "" ? null : Number(paletes);
  const paletesOk = qtd !== null && Number.isInteger(qtd) && qtd >= 1 && qtd <= 100;

  useEffect(() => {
    if (modo !== "remarcar" || !paletesOk || !dia) {
      setHorarios(null);
      return;
    }
    let cancelado = false;
    setHorarios(null);
    supabase
      .rpc("horarios_remarcar", { p_agendamento: agendamentoId, p_dia: dia, p_qtd_paletes: qtd })
      .then(({ data, error }) => {
        if (cancelado) return;
        if (error) {
          setErro("Não foi possível carregar os horários.");
          setHorarios([]);
          return;
        }
        const lista = (data as Horario[]) ?? [];
        setHorarios(lista);
        setEscolhido((e) => (lista.some((h) => h.inicio === e) ? e : null));
      });
    return () => {
      cancelado = true;
    };
  }, [supabase, modo, dia, qtd, paletesOk, agendamentoId]);

  async function remarcar() {
    setErro(null);
    if (!paletesOk) return setErro("Informe a quantidade de paletes (1 a 100).");
    if (!escolhido) return setErro("Escolha o novo horário.");
    setEnviando(true);
    const { error } = await supabase.rpc("remarcar_agendamento_fornecedor", {
      p_agendamento: agendamentoId,
      p_inicio: escolhido,
      p_qtd_paletes: qtd,
    });
    setEnviando(false);
    if (error) return setErro(error.message);
    setModo("fechado");
    router.refresh();
  }

  async function cancelar() {
    setErro(null);
    setEnviando(true);
    const { error } = await supabase.rpc("cancelar_agendamento_fornecedor", { p_agendamento: agendamentoId });
    setEnviando(false);
    if (error) return setErro(error.message);
    router.push(`/agendar/${slug}/agendamentos`);
    router.refresh();
  }

  if (modo === "fechado") {
    return (
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-claro" onClick={() => setModo("remarcar")}>
          Remarcar
        </button>
        <button
          type="button"
          className="btn border border-red-700 bg-white text-red-800 hover:bg-red-50"
          onClick={() => setModo("cancelar")}
        >
          Cancelar agendamento
        </button>
      </div>
    );
  }

  if (modo === "cancelar") {
    return (
      <div className="cartao flex flex-col gap-3 border-red-200 p-5">
        <p className="font-semibold">Cancelar este agendamento?</p>
        <p className="text-sm text-[#3E4C55]">O horário fica livre para outros fornecedores. Não dá para desfazer.</p>
        {erro && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
            {erro}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={enviando} onClick={cancelar} className="btn bg-red-700 text-white">
            {enviando ? "Cancelando…" : "Sim, cancelar"}
          </button>
          <button type="button" className="btn-claro" onClick={() => setModo("fechado")}>
            Voltar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="cartao flex flex-col gap-4 p-5">
      <p className="font-semibold">Remarcar</p>
      {!aprovacaoAutomatica && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
          O novo horário precisa ser aprovado de novo pelo armazém.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="rotulo">
          Novo dia
          <input type="date" min={hojeISO()} value={dia} onChange={(e) => setDia(e.target.value)} className="campo font-mono" />
        </label>
        <label className="rotulo">
          Paletes
          <input
            type="number"
            min={1}
            max={100}
            inputMode="numeric"
            value={paletes}
            onChange={(e) => setPaletes(e.target.value)}
            className="campo font-mono"
          />
        </label>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Novo horário</legend>
        {!paletesOk ? (
          <p className="text-sm text-apagado">Informe a quantidade de paletes.</p>
        ) : horarios === null ? (
          <p className="text-sm text-apagado">Carregando horários…</p>
        ) : horarios.length === 0 ? (
          <p className="text-sm">{feriadoNacional(dia) ? `Feriado nacional (${feriadoNacional(dia)}): unidade fechada neste dia. Escolha outro dia.` : "Nenhum horário livre neste dia. Tente outro dia."}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
            {horarios.map((h) => (
              <button
                key={h.inicio}
                type="button"
                aria-pressed={escolhido === h.inicio}
                onClick={() => setEscolhido(h.inicio)}
                className={`min-h-12 rounded-lg font-mono font-semibold ${
                  escolhido === h.inicio ? "bg-marca text-white" : "border border-[#BCC9D4] bg-white"
                }`}
              >
                {hora(h.inicio)}
              </button>
            ))}
          </div>
        )}
      </fieldset>
      {erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {erro}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={enviando} onClick={remarcar} className="btn-marca">
          {enviando ? "Salvando…" : "Confirmar novo horário"}
        </button>
        <button type="button" className="btn-claro" onClick={() => setModo("fechado")}>
          Voltar
        </button>
      </div>
    </div>
  );
}
