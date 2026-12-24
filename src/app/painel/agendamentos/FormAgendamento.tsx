"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { hojeISO, hora } from "@/lib/datas";
import { feriadoNacional } from "@/lib/feriados";
import { duracaoEstimada, duracaoTexto, type Horario, type Operacao, type TipoCarga } from "@/lib/tipos";

type Props = {
  fornecedores: { id: string; nome: string }[];
  tipos: TipoCarga[];
  /** Editando: dados atuais (fornecedor e operação não mudam) */
  atual?: {
    id: string;
    fornecedor_nome: string;
    operacao: Operacao;
    tipo_carga_id: string;
    qtd_paletes: number | null;
    observacao: string | null;
    prioritaria: boolean;
    dia: string;
    inicio: string;
  };
};

/** Agendamento feito pelo admin ou pelo planejador: já entra confirmado. */
export function FormAgendamento({ fornecedores, tipos, atual }: Props) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [fornecedorId, setFornecedorId] = useState(fornecedores.length === 1 ? fornecedores[0].id : "");
  const [operacao, setOperacao] = useState<Operacao>(atual?.operacao ?? "descarga");
  const [tipoId, setTipoId] = useState(atual?.tipo_carga_id ?? tipos[0]?.id ?? "");
  const [paletes, setPaletes] = useState(atual?.qtd_paletes ? String(atual.qtd_paletes) : "");
  const [dia, setDia] = useState(atual?.dia ?? hojeISO());
  const [observacao, setObservacao] = useState(atual?.observacao ?? "");
  const [prioritaria, setPrioritaria] = useState(atual?.prioritaria ?? false);
  const [horarios, setHorarios] = useState<Horario[] | null>(null);
  const [inicio, setInicio] = useState<string | null>(atual?.inicio ?? null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const tipo = tipos.find((t) => t.id === tipoId);
  const qtd = paletes === "" ? null : Number(paletes);
  const paletesOk = qtd !== null && Number.isInteger(qtd) && qtd >= 1 && qtd <= 100;
  const duracao = tipo && paletesOk ? duracaoEstimada(tipo.duracao_min, Number(tipo.minutos_por_palete ?? 0), qtd) : null;

  useEffect(() => {
    if (!tipoId || !paletesOk || !dia) {
      setHorarios(null);
      return;
    }
    let cancelado = false;
    setHorarios(null);
    supabase
      .rpc("horarios_internos", {
        p_dia: dia,
        p_tipo_carga_id: tipoId,
        p_operacao: operacao,
        p_qtd_paletes: qtd,
        p_ignorar: atual?.id ?? null,
      })
      .then(({ data, error }) => {
        if (cancelado) return;
        if (error) {
          setErro("Não foi possível carregar os horários.");
          setHorarios([]);
          return;
        }
        const lista = (data as Horario[]) ?? [];
        setHorarios(lista);
        setInicio((i) => (lista.some((h) => h.inicio === i) ? i : null));
      });
    return () => {
      cancelado = true;
    };
  }, [supabase, tipoId, operacao, qtd, paletesOk, dia, atual?.id]);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!atual && !fornecedorId) return setErro("Escolha o fornecedor.");
    if (!tipoId) return setErro("Escolha o tipo de carga.");
    if (!paletesOk) return setErro("Informe a quantidade de paletes (1 a 100).");
    if (!inicio) return setErro("Escolha um horário.");

    setEnviando(true);
    try {
      const { data, error } = atual
        ? await supabase.rpc("editar_agendamento_interno", {
            p_agendamento: atual.id,
            p_inicio: inicio,
            p_tipo_carga_id: tipoId,
            p_qtd_paletes: qtd,
            p_observacao: observacao,
            p_prioritaria: prioritaria,
          })
        : await supabase.rpc("criar_agendamento_interno", {
            p_fornecedor_id: fornecedorId,
            p_operacao: operacao,
            p_tipo_carga_id: tipoId,
            p_inicio: inicio,
            p_qtd_paletes: qtd,
            p_observacao: observacao,
            p_prioritaria: prioritaria,
          });
      if (error) return setErro(error.message);
      const msg = atual ? "Agendamento alterado." : `Agendamento ${data as string} criado e confirmado.`;
      router.push(`/painel/agendamentos?ok=${encodeURIComponent(msg)}`);
      router.refresh();
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : "Não foi possível concluir. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={salvar} className="flex flex-col gap-5" noValidate>
      {atual ? (
        <p className="cartao p-4 text-sm">
          <b>{atual.fornecedor_nome}</b> · {atual.operacao === "descarga" ? "Entrega" : "Retirada"}
        </p>
      ) : (
        <>
          <label className="rotulo">
            Fornecedor *
            <select value={fornecedorId} onChange={(e) => setFornecedorId(e.target.value)} className="campo" required>
              <option value="" disabled>
                Escolha o fornecedor
              </option>
              {fornecedores.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
            </select>
          </label>
          <div role="group" aria-label="Operação" className="grid grid-cols-2 gap-2">
            {(
              [
                ["descarga", "Entrega"],
                ["carga", "Retirada"],
              ] as const
            ).map(([v, n]) => (
              <button
                key={v}
                type="button"
                aria-pressed={operacao === v}
                onClick={() => setOperacao(v)}
                className={`min-h-12 rounded-xl font-semibold ${
                  operacao === v ? "border-2 border-marca bg-marca-claro" : "border border-[#BCC9D4] bg-white"
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Tipo de carga *</legend>
        <div className="grid grid-cols-2 gap-2">
          {tipos.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tipoId === t.id}
              onClick={() => setTipoId(t.id)}
              className={`min-h-12 rounded-xl px-3 font-semibold ${
                tipoId === t.id ? "border-2 border-marca bg-marca-claro" : "border border-[#BCC9D4] bg-white"
              }`}
            >
              {t.nome}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <label className="rotulo">
          Quantidade de paletes *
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
        <label className="rotulo">
          Dia *
          <input type="date" min={hojeISO()} value={dia} onChange={(e) => setDia(e.target.value)} className="campo font-mono" />
        </label>
      </div>
      {duracao !== null && (
        <p className="text-sm text-[#3E4C55]">
          Tempo estimado: <b>{duracaoTexto(duracao)}</b>
        </p>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Horário *</legend>
        {!paletesOk ? (
          <p className="text-sm text-apagado">Informe a quantidade de paletes para ver os horários.</p>
        ) : horarios === null ? (
          <p className="text-sm text-apagado">Carregando horários…</p>
        ) : horarios.length === 0 ? (
          <p className="cartao p-4 text-sm">{feriadoNacional(dia) ? `Feriado nacional (${feriadoNacional(dia)}): unidade fechada neste dia. Escolha outro dia.` : "Nenhum horário livre neste dia. Tente outro dia."}</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
            {horarios.map((h) => (
              <button
                key={h.inicio}
                type="button"
                aria-pressed={inicio === h.inicio}
                onClick={() => setInicio(h.inicio)}
                className={`min-h-12 rounded-lg font-mono font-semibold ${
                  inicio === h.inicio ? "bg-marca text-white" : "border border-[#BCC9D4] bg-white"
                }`}
              >
                {hora(h.inicio)}
              </button>
            ))}
          </div>
        )}
      </fieldset>

      <label className="rotulo">
        Observação
        <input
          value={observacao}
          onChange={(e) => setObservacao(e.target.value)}
          maxLength={500}
          placeholder="Ex.: pedido 4500123, material urgente"
          className="campo"
        />
      </label>

      <label
        className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border p-3 ${
          prioritaria ? "border-2 border-red-700 bg-red-50" : "border-[#BCC9D4] bg-white"
        }`}
      >
        <input
          type="checkbox"
          checked={prioritaria}
          onChange={(e) => setPrioritaria(e.target.checked)}
          className="h-5 w-5 accent-red-700"
        />
        <span className="flex flex-col">
          <span className="font-semibold">Carga prioritária</span>
          <span className="text-sm text-apagado">Aparece em destaque e passa à frente na fila do pátio.</span>
        </span>
      </label>

      {erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {erro}
        </p>
      )}

      <button type="submit" disabled={enviando} className="btn-marca min-h-12 text-base">
        {enviando ? "Salvando…" : atual ? "Salvar alterações" : "Agendar (já confirmado)"}
      </button>
    </form>
  );
}
