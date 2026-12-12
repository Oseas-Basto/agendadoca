import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { AutoAtualizar } from "@/components/AutoAtualizar";
import { BotaoStatus } from "@/components/BotaoStatus";
import { CampoFoto } from "@/components/CampoFoto";
import { LerQR } from "@/components/LerQR";
import { ChamarDoca } from "@/components/ChamarDoca";
import { SeloPrioridade } from "@/components/SeloPrioridade";
import { StatusPill } from "@/components/StatusPill";
import { fazerCheckin, registrarChegadaAntecipada, registrarSaidaEntrada } from "@/app/painel/actions";
import { casoPorAgendamento, lerCasosAntecipadas, quandoAgendado, type ChegadaAntecipada } from "@/lib/antecipadas";
import { exigirPapel, podeChamarDoca } from "@/lib/papel";
import { aguardaDocs, lerPatio } from "@/lib/patio";
import { tempoRestanteEstadia, textoTempoEstadia } from "@/lib/estadia";
import { createClient } from "@/lib/supabase/server";
import { diaCurto, diaDoISO, hojeISO, hora, limitesDoDia, somarDias } from "@/lib/datas";
import { nomeTransportadora, SELECT_AGENDAMENTO, type Agendamento, type Status } from "@/lib/tipos";

type Aba = "esperados" | "patio" | "sairam";
type Props = { searchParams: Promise<{ aba?: string; q?: string; erro?: string; aviso?: string }> };

type Entrada = {
  id: string;
  tipo: "veiculo_sem_agendamento" | "outra_entrega" | "visitante";
  placa: string | null;
  pessoa_nome: string;
  empresa_origem: string | null;
  nota_fiscal: string | null;
  observacao: string | null;
  entrada_em: string;
  saida_em: string | null;
  setor: string;
};

export const metadata = { title: "Portaria · AgendaDoca" };

const ABAS: { id: Aba; nome: string; status: Status[] }[] = [
  { id: "esperados", nome: "Esperados", status: ["solicitado", "confirmado"] },
  { id: "patio", nome: "No pátio", status: ["chegou", "em_doca", "liberado"] },
  { id: "sairam", nome: "Saíram", status: ["concluido"] },
];

function limpar(s: string | null | undefined) {
  return (s ?? "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

type Foto = { empresaId: string; obrigatoria: boolean };

/** Check-in do caminhão agendado. O que o fornecedor não informou, a portaria preenche aqui. */
function Checkin({ a, origem, foto }: { a: Agendamento; origem: string; foto: Foto }) {
  const semTransportadora = !nomeTransportadora(a);
  return (
    <form action={fazerCheckin} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={a.id} />
      <input type="hidden" name="origem" value={origem} />
      {(!a.placa || !a.motorista_nome || semTransportadora) && (
        <div className="grid grid-cols-2 gap-2">
          {semTransportadora && (
            <label className="rotulo col-span-2 text-sm">
              Transportadora *
              <input name="transportadora" required maxLength={120} autoComplete="off" className="campo" />
            </label>
          )}
          {!a.placa && (
            <label className="rotulo text-sm">
              Placa *
              <input
                name="placa"
                required
                maxLength={8}
                autoComplete="off"
                placeholder="ABC1D23"
                className="campo font-mono uppercase"
              />
            </label>
          )}
          {!a.motorista_nome && (
            <label className="rotulo text-sm">
              Motorista *
              <input name="motorista_nome" required maxLength={120} autoComplete="off" className="campo" />
            </label>
          )}
        </div>
      )}
      <CampoFoto name="foto" empresaId={foto.empresaId} rotulo="Foto do motorista" obrigatoria={foto.obrigatoria} />
      <BotaoEnviar classe="btn min-h-14 w-full bg-marca text-lg text-white" pendente="Registrando…">
        ✓ Check-in
      </BotaoEnviar>
    </form>
  );
}

/**
 * Registro de chegada antecipada: veículo agendado para data futura.
 * Não é check-in — abre o caso para o recebimento decidir o encaixe.
 */
function RegistroAntecipada({ a, origem, foto, rotulo }: { a: Agendamento; origem: string; foto: Foto; rotulo: string }) {
  const semTransportadora = !nomeTransportadora(a);
  return (
    <form action={registrarChegadaAntecipada} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={a.id} />
      <input type="hidden" name="origem" value={origem} />
      {(!a.placa || !a.motorista_nome || semTransportadora) && (
        <div className="grid grid-cols-2 gap-2">
          {semTransportadora && (
            <label className="rotulo col-span-2 text-sm">
              Transportadora *
              <input name="transportadora" required maxLength={120} autoComplete="off" className="campo" />
            </label>
          )}
          {!a.placa && (
            <label className="rotulo text-sm">
              Placa *
              <input
                name="placa"
                required
                maxLength={8}
                autoComplete="off"
                placeholder="ABC1D23"
                className="campo font-mono uppercase"
              />
            </label>
          )}
          {!a.motorista_nome && (
            <label className="rotulo text-sm">
              Motorista *
              <input name="motorista_nome" required maxLength={120} autoComplete="off" className="campo" />
            </label>
          )}
        </div>
      )}
      <CampoFoto name="foto" empresaId={foto.empresaId} rotulo="Foto do motorista" obrigatoria={foto.obrigatoria} />
      <BotaoEnviar classe="btn min-h-14 w-full bg-amber-500 text-lg text-amber-950" pendente="Registrando…">
        {rotulo}
      </BotaoEnviar>
      <p className="text-sm text-apagado">
        O veículo não entra ainda: o recebimento decide se encaixa na agenda de hoje ou recusa.
      </p>
    </form>
  );
}

function CartaoEntrada({ e, origem }: { e: Entrada; origem: string }) {
  const veiculo = e.tipo === "veiculo_sem_agendamento";
  return (
    <article className={`cartao flex flex-col gap-3 border-l-4 p-4 ${e.saida_em ? "border-l-[#9CA3AF] opacity-75" : "border-l-purple-600"}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xl font-semibold tracking-wide">
          {e.placa ?? (veiculo ? "—" : e.tipo === "visitante" ? "A pé" : "Entrega")}
        </span>
        <span className="rounded-full bg-purple-100 px-2.5 py-1 text-xs font-bold text-purple-900">
          {veiculo ? "Sem agendamento" : e.tipo === "visitante" ? "Visitante" : "Outra entrega"}
        </span>
      </div>
      <div className="flex flex-col text-sm">
        <span className="font-semibold">
          {e.pessoa_nome}
          {e.empresa_origem ? ` · ${e.empresa_origem}` : ""}
        </span>
        <span className="text-apagado">
          Para <b className="text-ink">{e.setor}</b> · entrou {hora(e.entrada_em)}
          {e.saida_em ? ` · saiu ${hora(e.saida_em)}` : ""}
          {e.nota_fiscal ? ` · NF ${e.nota_fiscal}` : ""}
        </span>
        {e.observacao && <span className="text-apagado">{e.observacao}</span>}
      </div>
      {!e.saida_em && (
        <form action={registrarSaidaEntrada}>
          <input type="hidden" name="id" value={e.id} />
          <input type="hidden" name="origem" value={origem} />
          <BotaoEnviar classe="btn min-h-12 w-full border border-[#BCC9D4] bg-white text-base text-ink" pendente="Registrando…">
            Checkout (saída)
          </BotaoEnviar>
        </form>
      )}
    </article>
  );
}

export default async function Portaria({ searchParams }: Props) {
  const params = await searchParams;
  const aba = ABAS.find((a) => a.id === params.aba) ?? ABAS[0];
  const busca = limpar(params.q);
  const hoje = hojeISO();
  const { de, ate } = limitesDoDia(hoje);
  const deUtc = new Date(de).toISOString();
  const ateUtc = new Date(ate).toISOString();
  // Busca também ontem e amanhã: caminhão adiantado ou atrasado aparece ao procurar a placa/código
  const ontemUtc = new Date(limitesDoDia(somarDias(hoje, -1)).de).toISOString();
  const depoisUtc = new Date(limitesDoDia(somarDias(hoje, 1)).ate).toISOString();

  const supabase = await createClient();
  const chama = podeChamarDoca(await exigirPapel(["portaria", "admin"]));
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [patio, { data, error }, { data: futurosData }, casos, { data: entradasData }, { data: perfil }, { data: unidade }] =
    await Promise.all([
    chama ? lerPatio(supabase) : Promise.resolve(null),
    // De ontem a amanhã e qualquer caminhão ainda dentro (mesmo agendado para outro dia)
    supabase
      .from("agendamentos")
      .select(SELECT_AGENDAMENTO)
      .in("status", ["solicitado", "confirmado", "chegou", "em_doca", "liberado", "concluido"])
      .or(`and(inicio.gte.${ontemUtc},inicio.lt.${depoisUtc}),status.in.(chegou,em_doca,liberado),and(status.eq.concluido,saiu_em.gte.${ontemUtc},saiu_em.lt.${depoisUtc})`)
      .order("inicio"),
    // Na pesquisa, também os agendados para depois de amanhã ainda não atendidos:
    // veículo que chegou muito adiantado aparece ao procurar placa/código/nome
    busca
      ? supabase
          .from("agendamentos")
          .select(SELECT_AGENDAMENTO)
          .in("status", ["solicitado", "confirmado"])
          .gte("inicio", depoisUtc)
          .order("inicio")
          .limit(100)
      : Promise.resolve({ data: [] as never[] }),
    lerCasosAntecipadas(supabase),
    // Entradas de hoje, saídas de hoje e qualquer uma que ainda não saiu
    supabase
      .from("entradas")
      .select("id, tipo, placa, pessoa_nome, empresa_origem, nota_fiscal, observacao, entrada_em, saida_em, setor")
      .or(`saida_em.is.null,entrada_em.gte.${deUtc},and(saida_em.gte.${deUtc},saida_em.lt.${ateUtc})`)
      .order("entrada_em", { ascending: false })
      .limit(300),
    supabase.from("usuarios").select("empresa_id").eq("id", user?.id ?? "").maybeSingle(),
    supabase.from("unidades").select("foto_obrigatoria, limite_espera_min").order("criado_em").limit(1).maybeSingle(),
  ]);
  const foto: Foto = {
    empresaId: (perfil?.empresa_id as string | undefined) ?? "",
    obrigatoria: (unidade?.foto_obrigatoria as boolean | undefined) ?? true,
  };
  // Limite de espera no pátio (Lei 11.442/2007, art. 11 §5º: 5 h); padrão 300 min.
  const limiteMin = (unidade?.limite_espera_min as number | undefined) ?? 300;

  const doDia = (iso: string) => iso >= deUtc && iso < ateUtc;
  // Sem busca: esperados e saídas são os de hoje. Com busca: de ontem em diante,
  // incluindo os agendados para datas futuras (chegada antecipada).
  // Concluídos contam pelo dia da saída real (saiu_em), não pela data agendada:
  // um caminhão agendado para amanhã que saiu hoje aparece em "Saíram" hoje.
  const brutos = [...((data ?? []) as unknown as Agendamento[]), ...((futurosData ?? []) as unknown as Agendamento[])];
  const unicos = [...new Map(brutos.map((a) => [a.id, a])).values()].sort((a, b) => a.inicio.localeCompare(b.inicio));
  const ehDoDia = (a: Agendamento) =>
    ["chegou", "em_doca", "liberado"].includes(a.status) ||
    (a.status === "concluido"
      ? a.saiu_em
        ? doDia(new Date(a.saiu_em).toISOString())
        : doDia(new Date(a.inicio).toISOString())
      : doDia(new Date(a.inicio).toISOString()));
  const todos = unicos.filter((a) => ehDoDia(a) || !!busca);
  const entradas = (entradasData ?? []) as unknown as Entrada[];
  const agora = Date.now();

  const casaBusca = (...campos: (string | null | undefined)[]) => !busca || campos.some((c) => limpar(c).includes(busca));
  const agendados = todos
    .filter((a) => aba.status.includes(a.status))
    .filter((a) => casaBusca(a.placa, a.codigo, nomeTransportadora(a), a.fornecedor, a.motorista_nome));
  const entradasDaAba = entradas
    .filter((e) => (aba.id === "patio" ? !e.saida_em : aba.id === "sairam" ? !!e.saida_em : false))
    .filter((e) => casaBusca(e.placa, e.pessoa_nome, e.empresa_origem, e.setor));

  // Contadores das abas são sempre os do dia, mesmo durante a pesquisa
  const doDiaLista = unicos.filter(ehDoDia);
  const contagem: Record<Aba, number> = {
    esperados: doDiaLista.filter((a) => ABAS[0].status.includes(a.status)).length,
    patio: doDiaLista.filter((a) => ABAS[1].status.includes(a.status)).length + entradas.filter((e) => !e.saida_em).length,
    sairam:
      doDiaLista.filter((a) => a.status === "concluido" && a.saiu_em && doDia(new Date(a.saiu_em).toISOString())).length +
      entradas.filter((e) => e.saida_em && doDia(new Date(e.saida_em).toISOString())).length,
  };

  // Casos de chegada antecipada: aguardando decisão (seção própria) e o
  // desfecho de hoje, para a portaria acompanhar sem pesquisar de novo
  const casosMapa = casoPorAgendamento(casos);
  const aguardando = casos.filter((c) => c.status === "aguardando");
  const idsAguardando = aguardando.map((c) => c.agendamento_id).filter((id) => !unicos.some((a) => a.id === id));
  const { data: aguardandoData } = idsAguardando.length
    ? await supabase.from("agendamentos").select(SELECT_AGENDAMENTO).in("id", idsAguardando)
    : { data: [] as never[] };
  const agendamentoPorId = new Map(
    [...unicos, ...((aguardandoData ?? []) as unknown as Agendamento[])].map((a) => [a.id, a]),
  );

  const origem = `/painel/portaria?${new URLSearchParams({ aba: aba.id, ...(busca ? { q: busca } : {}) }).toString()}`;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 sm:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm text-apagado">Hoje · {hora(new Date().toISOString())}</span>
          <h1 className="text-3xl font-bold tracking-tight">Portaria</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <LerQR />
          <Link href="/painel/portaria/entrada" className="btn-escuro min-h-12">
            + Sem agendamento
          </Link>
        </div>
      </div>
      <AutoAtualizar segundos={30} />

      <form className="flex gap-2" role="search">
        <input type="hidden" name="aba" value={aba.id} />
        <label className="sr-only" htmlFor="q">
          Buscar por placa, código ou nome
        </label>
        <input
          id="q"
          name="q"
          type="search"
          defaultValue={busca}
          placeholder="Placa, código ou nome"
          className="campo font-mono uppercase"
        />
        <button className="btn-escuro min-h-12">Buscar</button>
      </form>

      <div role="group" aria-label="Filtro" className="grid grid-cols-3 gap-2">
        {ABAS.map((a) => {
          const ativo = a.id === aba.id;
          return (
            <Link
              key={a.id}
              href={`/painel/portaria?aba=${a.id}`}
              aria-current={ativo ? "page" : undefined}
              className={`btn text-sm ${ativo ? "bg-marca text-white" : "border border-linha bg-white text-ink"}`}
            >
              {a.nome} · {contagem[a.id]}
            </Link>
          );
        })}
      </div>

      {params.aviso && (
        <p
          role="status"
          className={`rounded-lg px-4 py-3 text-base font-semibold ${
            /Avise o operador/.test(params.aviso) ? "bg-amber-100 text-amber-950" : "bg-green-50 text-green-900"
          }`}
        >
          {params.aviso}
        </p>
      )}
      <AvisoErro mensagem={params.erro ?? (error ? "Não foi possível carregar as chegadas." : undefined)} />

      {aba.id === "esperados" && aguardando.length > 0 && (
        <section aria-label="Chegadas antecipadas aguardando decisão" className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-amber-900">
            ⏰ Chegada antecipada · aguardando decisão do recebimento · {aguardando.length}
          </h2>
          {aguardando.map((c) => {
            const a = agendamentoPorId.get(c.agendamento_id);
            return (
              <article key={c.id} className="cartao flex flex-col gap-1 border-l-4 border-l-amber-500 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xl font-semibold tracking-wide">{c.placa ?? a?.placa ?? "—"}</span>
                  <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">
                    Aguardando decisão
                  </span>
                </div>
                <span className="text-sm">
                  <span className="font-semibold">
                    {c.transportadora_nome ?? (a ? nomeTransportadora(a) : null) ?? a?.fornecedor ?? "—"}
                    {c.motorista_nome ? ` · ${c.motorista_nome}` : ""}
                  </span>
                  <span className="text-apagado">
                    {" "}
                    · {a?.codigo ?? ""} · agendado para {quandoAgendado(c.agendado_para)} · chegou hoje às{" "}
                    {hora(c.registrado_em)}
                  </span>
                </span>
              </article>
            );
          })}
        </section>
      )}

      {agendados.length === 0 && entradasDaAba.length === 0 && !error && (
        <p className="py-10 text-center text-apagado">Nenhum veículo nesta lista.</p>
      )}

      {agendados.map((a) => {
        const atrasado = a.status === "confirmado" && new Date(a.inicio).getTime() < agora;
        // Agendado para data futura e ainda não atendido: chegada antecipada,
        // sem check-in direto — quem decide o encaixe é o recebimento
        const futuro = diaDoISO(a.inicio) > hoje && ["solicitado", "confirmado"].includes(a.status);
        const caso: ChegadaAntecipada | undefined = casosMapa.get(a.id);
        const estadia =
          ["chegou", "em_doca", "liberado"].includes(a.status) && a.chegou_em
            ? tempoRestanteEstadia(a.chegou_em, limiteMin, agora)
            : null;
        const seloEstadia = estadia
          ? estadia.excedido
            ? "bg-red-100 text-red-900"
            : estadia.restanteMin <= 60
              ? "bg-amber-100 text-amber-950"
              : "bg-green-100 text-green-900"
          : "";
        return (
          <article
            key={a.id}
            className={`cartao flex flex-col gap-3 p-4 ${atrasado ? "border-2 border-red-700" : ""} ${
              a.status === "concluido" ? "opacity-75" : ""
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xl font-semibold tracking-wide">{a.placa ?? "Placa a informar"}</span>
              <span className="flex flex-wrap justify-end gap-1">
                {futuro && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-950">
                    ⏰ Antecipado
                  </span>
                )}
                <SeloPrioridade prioritaria={a.prioritaria} />
                <StatusPill status={a.status} atrasado={atrasado} />
              </span>
            </div>
            <div className="flex flex-col text-sm">
              <span className="font-semibold">
                {nomeTransportadora(a) ?? a.fornecedor ?? "Transportadora a informar"}
                {a.motorista_nome ? ` · ${a.motorista_nome}` : ""}
              </span>
              <span className="text-apagado">
                {a.codigo} · {diaDoISO(a.inicio) !== hoje ? `${diaCurto(diaDoISO(a.inicio))} ` : ""}
                {hora(a.inicio)} · {a.operacao === "descarga" ? "entrega" : "retirada"}
                {a.fornecedor && a.transportadoras ? ` · ${a.fornecedor}` : ""}
              </span>
            </div>

            {estadia && (
              <span className={`inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${seloEstadia}`}>
                ◷ Estadia · {textoTempoEstadia(a.chegou_em, limiteMin, agora)}
              </span>
            )}

            {futuro && (
              <>
                <p className="rounded-lg bg-amber-100 px-4 py-3 text-base font-semibold text-amber-950">
                  Agendado para {quandoAgendado(a.inicio)} — chegou antecipado.
                </p>
                {caso?.status === "aguardando" ? (
                  <p className="rounded-lg bg-chao px-4 py-3 text-sm font-semibold text-apagado">
                    Chegada antecipada registrada às {hora(caso.registrado_em)} · aguardando a decisão do recebimento
                    (encaixar hoje ou recusar).
                  </p>
                ) : (
                  <>
                    {caso?.status === "recusado" && (
                      <p className="rounded-lg bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">
                        Recusado pelo recebimento{caso.decidido_em ? ` às ${hora(caso.decidido_em)}` : ""}
                        {caso.motivo_recusa ? `: ${caso.motivo_recusa}` : ""}. O agendamento continua valendo para{" "}
                        {quandoAgendado(a.inicio)}.
                      </p>
                    )}
                    <RegistroAntecipada
                      a={a}
                      origem={origem}
                      foto={foto}
                      rotulo={caso?.status === "recusado" ? "Registrar nova chegada antecipada" : "Registrar chegada antecipada"}
                    />
                  </>
                )}
              </>
            )}
            {a.status === "solicitado" && !futuro && (
              <>
                <p className="rounded-lg bg-amber-100 px-4 py-3 text-sm font-semibold text-amber-950">
                  Agendamento ainda não aprovado. Pode fazer o check-in: o operador será avisado para liberar.
                </p>
                <Checkin a={a} origem={origem} foto={foto} />
              </>
            )}
            {a.status === "chegou" && a.precisa_liberacao && (
              <p className="rounded-lg bg-amber-100 px-4 py-3 text-sm font-semibold text-amber-950">
                Aguardando liberação do operador. Avise o operador.
              </p>
            )}
            {a.status === "confirmado" && !futuro && <Checkin a={a} origem={origem} foto={foto} />}
            {a.status === "chegou" &&
              !a.precisa_liberacao &&
              (patio ? (
                <ChamarDoca
                  id={a.id}
                  origem={origem}
                  docasLivres={patio.livresPara(a.operacao)}
                  aguardaDocs={aguardaDocs(patio, a)}
                  linkDocs={`/painel/recebimento/${a.id}`}
                  semDocaTexto={`Nenhuma doca livre para ${a.operacao === "descarga" ? "descarga" : "carregamento"} agora`}
                />
              ) : (
                <p className="rounded-lg bg-chao px-4 py-3 text-sm font-semibold text-apagado">
                  No pátio · aguardando o operador chamar para a doca
                </p>
              ))}
            {a.status === "em_doca" && (
              <>
                {a.docas?.nome && (
                  <p className="rounded-lg bg-ceu px-4 py-3 text-lg text-noite">
                    Vá para a <b>{a.docas.nome}</b>
                  </p>
                )}
                <BotaoStatus
                  id={a.id}
                  status="concluido"
                  rotulo="Checkout (saída)"
                  origem={origem}
                  classe="btn min-h-12 w-full border border-[#BCC9D4] bg-white text-base text-ink"
                />
              </>
            )}
            {a.status === "liberado" && (
              <BotaoStatus
                id={a.id}
                status="concluido"
                rotulo="✓ Checkout (saída)"
                origem={origem}
                classe="btn min-h-14 w-full bg-marca text-lg text-white"
              />
            )}
          </article>
        );
      })}

      {entradasDaAba.length > 0 && (
        <>
          <h2 className="pt-2 text-sm font-semibold uppercase tracking-wider text-apagado">Sem agendamento</h2>
          {entradasDaAba.map((e) => (
            <CartaoEntrada key={e.id} e={e} origem={origem} />
          ))}
        </>
      )}
    </main>
  );
}
