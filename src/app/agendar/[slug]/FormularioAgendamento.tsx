"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { diaLongo, hojeISO, hora, partesDoDia } from "@/lib/datas";
import { feriadoNacional } from "@/lib/feriados";
import { duracaoEstimada, duracaoTexto, type Horario, type Operacao, type UnidadePublica } from "@/lib/tipos";
import { EscolhaMotorista, salvarMemoria, type Escolha } from "./EscolhaMotorista";
import { NotasUpload, notasParaEnvio, problemaNasNotas, type ItemUpload } from "./NotasUpload";

type Props = { slug: string; unidade: UnidadePublica; empresaId: string; fornecedorId: string };

const ETAPAS = ["Carga", "Horário", "Motorista"];

function placaLimpa(s: string) {
  return s.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}


function CalendarioMes({
  mes,
  aoMudarMes,
  dia,
  horariosPorDia,
  aoEscolher,
}: {
  mes: string;
  aoMudarMes: (mes: string) => void;
  dia: string;
  horariosPorDia: Record<string, Horario[] | null>;
  aoEscolher: (dia: string) => void;
}) {
  const hoje = hojeISO();
  const mesAtual = mes < hoje.slice(0, 7) ? hoje.slice(0, 7) : mes;
  const [ano, numeroMes] = mesAtual.split("-").map(Number);
  const primeiro = new Date(Date.UTC(ano, numeroMes - 1, 1));
  const diasNoMes = new Date(Date.UTC(ano, numeroMes, 0)).getUTCDate();
  const vazios = primeiro.getUTCDay();
  const titulo = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", month: "long", year: "numeric" }).format(primeiro);

  function somarMes(delta: number) {
    const d = new Date(Date.UTC(ano, numeroMes - 1 + delta, 1));
    aoMudarMes(d.toISOString().slice(0, 7));
  }

  return (
    <aside className="cartao flex flex-col gap-3 p-4 xl:absolute xl:left-[calc(100%+24px)] xl:top-0 xl:w-80" aria-label="Calendário do mês">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label="Mês anterior"
          disabled={mesAtual <= hoje.slice(0, 7)}
          onClick={() => somarMes(-1)}
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-linha text-lg font-bold disabled:opacity-30"
        >
          ‹
        </button>
        <h2 className="text-base font-bold capitalize">{titulo}</h2>
        <button
          type="button"
          aria-label="Próximo mês"
          onClick={() => somarMes(1)}
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-linha text-lg font-bold"
        >
          ›
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase tracking-wide text-apagado" aria-hidden="true">
        {["D", "S", "T", "Q", "Q", "S", "S"].map((letra, i) => (
          <span key={i} className="py-1">{letra}</span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: vazios }, (_, i) => (
          <span key={`vazio-${i}`} />
        ))}
        {Array.from({ length: diasNoMes }, (_, i) => {
          const numero = i + 1;
          const data = `${mesAtual}-${String(numero).padStart(2, "0")}`;
          const passado = data < hoje;
          const horariosDia = horariosPorDia[data];
          const temHorario = !!horariosDia && horariosDia.length > 0;
          const feriado = feriadoNacional(data);
          const selecionado = data === dia;
          return (
            <button
              key={data}
              type="button"
              disabled={passado}
              aria-pressed={selecionado}
              aria-label={`${numero} de ${titulo}${passado ? ", já passou" : feriado ? `, feriado nacional: ${feriado}, fechado` : horariosDia === null || horariosDia === undefined ? ", carregando horários" : temHorario ? ", com horário livre" : ", sem horário livre"}`}
              title={feriado && !passado ? `Feriado nacional: ${feriado}` : undefined}
              onClick={() => aoEscolher(data)}
              className={`relative flex min-h-11 flex-col items-center justify-center rounded-lg text-sm font-semibold ${
                selecionado
                  ? "bg-marca text-white"
                  : passado
                    ? "text-apagado/40"
                    : temHorario
                      ? "bg-marca-claro text-noite hover:border hover:border-marca"
                      : "bg-chao text-apagado"
              } ${data === hoje && !selecionado ? "ring-2 ring-inset ring-marca" : ""}`}
            >
              {numero}
              {!passado && feriado ? (
                <span className={`absolute bottom-1 h-1.5 w-1.5 rounded-full ${selecionado ? "bg-white" : "bg-red-600"}`} />
              ) : !passado && temHorario ? (
                <span className={`absolute bottom-1 h-1.5 w-1.5 rounded-full ${selecionado ? "bg-white" : "bg-green-600"}`} />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-1 border-t border-linha pt-3 text-xs text-apagado">
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-green-600" /> Dia com horário livre
        </span>
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-red-600" /> Feriado nacional (fechado)
        </span>
        <span>Você pode agendar em qualquer data futura.</span>
      </div>
    </aside>
  );
}

export function FormularioAgendamento({ slug, unidade, empresaId, fornecedorId }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const hoje = useMemo(() => hojeISO(), []);

  const [etapa, setEtapa] = useState(1);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [codigo, setCodigo] = useState<string | null>(null);

  // Etapa 1
  // false explícito = a unidade desligou a operação (antes do 0007 os campos não existem)
  const aceita = { descarga: unidade.aceita_descarga !== false, carga: unidade.aceita_carga !== false };
  const [operacao, setOperacao] = useState<Operacao>(aceita.descarga || !aceita.carga ? "descarga" : "carga");
  const [tipoId, setTipoId] = useState(unidade.tipos[0]?.id ?? "");
  const [notas, setNotas] = useState<ItemUpload[]>([]);
  const [paletes, setPaletes] = useState("");

  // Etapa 2
  const [dia, setDia] = useState(hoje);
  const [mes, setMes] = useState(hoje.slice(0, 7));
  const [horariosPorDia, setHorariosPorDia] = useState<Record<string, Horario[] | null>>({});
  const chaveHorarios = useRef("");
  const horarios = horariosPorDia[dia] ?? null;
  const [inicio, setInicio] = useState<string | null>(null);

  // Etapa 3: transportadora e motorista cadastrados; só a placa é digitada
  const [escolha, setEscolha] = useState<Escolha>({ transportadoraId: null, motoristaId: null });
  const [placa, setPlaca] = useState("");

  const tipo = unidade.tipos.find((t) => t.id === tipoId);
  const qtdPaletes = paletes === "" ? null : Number(paletes);
  const duracao = tipo ? duracaoEstimada(tipo.duracao_min, Number(tipo.minutos_por_palete ?? 0), qtdPaletes) : null;

  // Sem prazo máximo: carrega os horários do mês que está no calendário
  // (pontinhos verdes) e guarda os meses já carregados.
  useEffect(() => {
    if (etapa !== 2 || !tipoId) return;
    let cancelado = false;
    const [ano, numeroMes] = mes.split("-").map(Number);
    const diasNoMes = new Date(Date.UTC(ano, numeroMes, 0)).getUTCDate();
    const diasMes = Array.from({ length: diasNoMes }, (_, i) =>
      `${mes}-${String(i + 1).padStart(2, "0")}`).filter((d) => d >= hoje);
    const chave = `${tipoId}|${operacao}|${qtdPaletes}`;
    if (chaveHorarios.current !== chave) {
      chaveHorarios.current = chave;
      setHorariosPorDia(Object.fromEntries(diasMes.map((d) => [d, null])));
    } else {
      setHorariosPorDia((atual) => ({
        ...atual,
        ...Object.fromEntries(diasMes.filter((d) => !(d in atual)).map((d) => [d, null])),
      }));
    }
    Promise.all(
      diasMes.map(async (d) => {
        const { data, error } = await supabase.rpc("horarios_livres", {
          p_slug: slug,
          p_dia: d,
          p_tipo_carga_id: tipoId,
          p_operacao: operacao,
          p_qtd_paletes: qtdPaletes,
        });
        return { dia: d, lista: ((data as Horario[] | null) ?? []), erro: !!error };
      }),
    ).then((resultados) => {
      if (cancelado) return;
      if (resultados.some((r) => r.erro)) {
        setErro("Não foi possível carregar os horários. Tente de novo.");
        setInicio(null);
        return;
      }
      setHorariosPorDia((atual) => ({
        ...atual,
        ...Object.fromEntries(resultados.map((r) => [r.dia, r.lista])),
      }));
      // Mantém o horário escolhido se ele ainda estiver livre (ex.: ao voltar da etapa 3)
      setInicio((atual) => {
        const lista = resultados.find((r) => r.dia === dia)?.lista;
        return lista?.some((h) => h.inicio === atual) ? atual : atual && !lista ? atual : null;
      });
    });
    return () => {
      cancelado = true;
    };
  }, [etapa, mes, hoje, tipoId, operacao, qtdPaletes, slug, supabase, dia]);

  function validarEtapa(): string | null {
    if (etapa === 1) {
      if (!tipoId) return "Escolha o tipo de carga.";
      if (qtdPaletes === null || !(Number.isInteger(qtdPaletes) && qtdPaletes >= 1 && qtdPaletes <= 100))
        return "Informe a quantidade de paletes (1 a 100).";
      const problema = problemaNasNotas(notas);
      if (problema) return problema;
    }
    if (etapa === 2 && !inicio) return "Escolha um horário.";
    if (etapa === 3) {
      // Tudo opcional nesta etapa; a placa, se informada, precisa ser válida (ABC1234 ou ABC1D23)
      if (placaLimpa(placa) && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(placaLimpa(placa)))
        return "Placa inválida. Use o formato ABC1234 ou ABC1D23.";
    }
    return null;
  }

  async function avancar() {
    const problema = validarEtapa();
    if (problema) {
      setErro(problema);
      return;
    }
    setErro(null);
    if (etapa < 3) {
      setEtapa(etapa + 1);
      return;
    }
    setEnviando(true);
    try {
      const { data, error } = await supabase.rpc("solicitar_agendamento", {
        p_slug: slug,
        p_operacao: operacao,
        p_tipo_carga_id: tipoId,
        p_inicio: inicio,
        p_transportadora_id: escolha.transportadoraId,
        p_motorista_id: escolha.motoristaId,
        p_placa: placaLimpa(placa) || null,
        p_qtd_paletes: qtdPaletes,
        p_notas: notasParaEnvio(notas),
      });
      if (error) {
        // As mensagens do banco já são para o usuário final ("Horário indisponível...").
        setErro(error.message);
        if (/horário/i.test(error.message)) setEtapa(2);
        else if (/palete/i.test(error.message)) setEtapa(1);
        return;
      }
      if (escolha.transportadoraId) salvarMemoria(slug, fornecedorId, escolha);
      setCodigo(data as string);
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : "Não foi possível concluir. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  function recomecar() {
    setCodigo(null);
    setEtapa(1);
    setInicio(null);
    setNotas([]);
    setPaletes("");
    setPlaca("");
  }

  const resumo = [
    operacao === "descarga" ? "Entrega" : "Retirada",
    tipo?.nome,
    inicio ? `${partesDoDia(dia).semana} ${dia.slice(8, 10)}/${dia.slice(5, 7)} às ${hora(inicio)}` : null,
    (() => {
      const nf = notas.filter((n) => n.tipo !== "pdf").length;
      const pdf = notas.length - nf;
      return [nf ? `${nf} ${nf === 1 ? "nota" : "notas"}` : null, pdf ? `${pdf} PDF` : null].filter(Boolean).join(" + ") || null;
    })(),
  ]
    .filter(Boolean)
    .join(" · ");

  if (codigo) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center gap-5 px-4 py-10 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green-100">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#166534" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
        <h1 className="text-2xl font-bold">{unidade.aprovacao_automatica ? "Agendamento confirmado" : "Solicitação enviada"}</h1>
        <p className="text-base text-[#475467]">
          {unidade.aprovacao_automatica ? "O horário está reservado." : "O armazém vai analisar o pedido."}
          {escolha.motoristaId
            ? " Mostre o código (ou o QR code em Meus agendamentos) na portaria."
            : " Informe a transportadora, o motorista e as notas depois, em Meus agendamentos."}
        </p>
        <div className="cartao flex w-full flex-col gap-1 p-5">
          <span className="text-sm text-apagado">Código para a portaria</span>
          <span className="font-mono text-3xl font-semibold tracking-wide">{codigo}</span>
          <span className="text-sm text-[#475467]">{resumo}</span>
          {unidade.aviso_chegada && (
            <p className="mt-3 rounded-lg bg-amber-100 px-4 py-3 text-base font-semibold text-amber-950" role="note">
              {unidade.aviso_chegada}
            </p>
          )}
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href={`/agendar/${slug}/agendamentos`} className="btn-marca">
            Ver meus agendamentos
          </Link>
          <button type="button" onClick={recomecar} className="btn-claro">
            Agendar outra entrega
          </button>
        </div>
      </main>
    );
  }

  if (unidade.tem_horario === false || (!aceita.descarga && !aceita.carga)) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center gap-3 px-4 py-12 text-center">
        <h1 className="text-2xl font-bold">Agendamentos fechados</h1>
        <p className="text-[#475467]">Esta unidade ainda não abriu horários para agendamento. Fale com o armazém.</p>
      </main>
    );
  }

  return (
    <>
      <div className="fundo-marca px-4 pb-4">
        <ol className="mx-auto flex max-w-lg gap-2" aria-label={`Etapa ${etapa} de 3`}>
          {ETAPAS.map((nome, i) => (
            <li key={nome} className="flex flex-1 flex-col gap-1.5">
              <span className={`h-1 rounded ${i < etapa ? "bg-white" : "bg-white/30"}`} />
              <span className={`text-xs ${i + 1 === etapa ? "font-semibold text-white" : "text-[#BFDBFE]"}`}>
                {nome}
              </span>
            </li>
          ))}
        </ol>
      </div>

      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 px-4 py-6">
        {etapa === 1 && (
          <>
            <h1 className="text-2xl font-bold">O que você vai fazer?</h1>
            <div role="group" aria-label="Operação" className="grid grid-cols-2 gap-2">
              {(
                [
                  ["descarga", "Entregar", "descarga no armazém"],
                  ["carga", "Retirar", "coleta de pedido"],
                ] as const
              )
                .filter(([valor]) => aceita[valor])
                .map(([valor, titulo, sub]) => (
                <button
                  key={valor}
                  type="button"
                  aria-pressed={operacao === valor}
                  onClick={() => setOperacao(valor)}
                  className={`flex min-h-16 flex-col items-center justify-center rounded-xl text-base font-semibold ${
                    operacao === valor ? "border-2 border-marca bg-marca-claro text-noite" : "border border-[#CBD5E1] bg-white"
                  }`}
                >
                  {titulo}
                  <span className="text-xs font-normal">{sub}</span>
                </button>
              ))}
            </div>

            <NotasUpload empresaId={empresaId} fornecedorId={fornecedorId} itens={notas} onChange={setNotas} />

            <div className="grid grid-cols-2 gap-3">
              <label className="rotulo">
                Quantidade de paletes *
                <input
                  className="campo font-mono"
                  type="number"
                  min={1}
                  max={100}
                  inputMode="numeric"
                  required
                  value={paletes}
                  onChange={(e) => setPaletes(e.target.value)}
                />
              </label>
              {duracao !== null && (
                <p className="self-end pb-3 text-sm text-[#475467]" aria-live="polite">
                  Tempo estimado: <b>{duracaoTexto(duracao)}</b>
                </p>
              )}
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">Tipo de carga</legend>
              {unidade.tipos.length === 0 && (
                <p className="text-sm text-apagado">Esta unidade ainda não cadastrou tipos de carga.</p>
              )}
              {unidade.tipos.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={tipoId === t.id}
                  onClick={() => setTipoId(t.id)}
                  className={`flex min-h-[52px] items-center justify-between rounded-xl px-4 py-3 text-left ${
                    tipoId === t.id ? "border-2 border-marca bg-marca-claro" : "border border-[#CBD5E1] bg-white"
                  }`}
                >
                  <span className="font-semibold">{t.nome}</span>
                </button>
              ))}
            </fieldset>
          </>
        )}

        {etapa === 2 && (
          <div className="relative flex flex-col gap-6">
            <section className="flex min-w-0 flex-col gap-5">
            <h1 className="text-2xl font-bold">Escolha o horário</h1>
            <p className="text-sm text-apagado">
              <b className="text-noite">{diaLongo(dia)}</b> · {tipo?.nome} ({duracao !== null ? duracaoTexto(duracao) : "—"}) ·
              agendamento com {unidade.antecedencia_min_h} h de antecedência
            </p>
            <div className="relative flex flex-col gap-6">
              <CalendarioMes mes={mes} aoMudarMes={setMes} dia={dia} horariosPorDia={horariosPorDia} aoEscolher={setDia} />

            {horarios === null ? (
              <p className="py-6 text-center text-apagado">Carregando horários…</p>
            ) : horarios.length === 0 ? (
              <p className={`cartao p-5 text-center ${feriadoNacional(dia) ? "border-red-200 bg-red-50 text-red-900" : "text-[#475467]"}`}>
                {feriadoNacional(dia)
                  ? `Feriado nacional (${feriadoNacional(dia)}): unidade fechada neste dia. Escolha outro dia.`
                  : "Nenhum horário livre neste dia. Tente outro dia."}
              </p>
            ) : (
              <div role="group" aria-label="Horário" className="grid grid-cols-3 gap-2">
                {horarios.map((h) => (
                  <button
                    key={h.inicio}
                    type="button"
                    aria-pressed={inicio === h.inicio}
                    onClick={() => setInicio(h.inicio)}
                    className={`min-h-12 rounded-lg font-mono text-[15px] font-semibold ${
                      inicio === h.inicio ? "bg-marca text-white" : "border border-[#CBD5E1] bg-white"
                    }`}
                  >
                    {hora(h.inicio)}
                    {h.vagas === 1 && (
                      <span className={`block font-sans text-[11px] font-normal ${inicio === h.inicio ? "text-ceu" : "text-amber-800"}`}>
                        última vaga
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            </div>
            </section>
          </div>
        )}

        {etapa === 3 && (
          <>
            <div className="flex flex-col gap-1">
              <h1 className="text-2xl font-bold">Quem vai {operacao === "descarga" ? "entregar" : "retirar"}?</h1>
              <p className="text-sm text-apagado">
                Opcional. Se ainda não sabe, envie assim e informe depois em Meus agendamentos.
              </p>
            </div>
            <EscolhaMotorista slug={slug} empresaId={empresaId} fornecedorId={fornecedorId} valor={escolha} onChange={setEscolha} />
            <label className="rotulo">
              Placa do veículo (opcional)
              <input
                className="campo font-mono uppercase"
                placeholder="ABC1D23"
                maxLength={8}
                autoComplete="off"
                value={placa}
                onChange={(e) => setPlaca(e.target.value)}
              />
            </label>
            <div className="cartao flex flex-col gap-1 p-4 text-sm">
              <span className="font-semibold">Resumo</span>
              <span className="text-[#475467]">{resumo}</span>
            </div>
          </>
        )}

        {erro && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
            {erro}
          </p>
        )}
      </main>

      <footer className="sticky bottom-0 border-t border-linha bg-white px-4 pb-6 pt-4">
        <div className="mx-auto flex max-w-lg gap-3">
          {etapa > 1 && (
            <button
              type="button"
              onClick={() => {
                setErro(null);
                setEtapa(etapa - 1);
              }}
              className="btn-claro min-h-[52px] text-base"
            >
              Voltar
            </button>
          )}
          <button
            type="button"
            onClick={avancar}
            disabled={enviando}
            className="btn-marca min-h-[52px] flex-1 text-[17px]"
          >
            {etapa < 3 ? "Continuar" : enviando ? "Enviando…" : unidade.aprovacao_automatica ? "Confirmar agendamento" : "Enviar solicitação"}
          </button>
        </div>
      </footer>
    </>
  );
}
