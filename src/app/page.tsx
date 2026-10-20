import Link from "next/link";
import { Logo } from "@/components/Logo";

export const metadata = {
  title: "AgendaDoca · Agendamento de docas",
  description:
    "Fornecedores agendam por um link, o armazém aprova, a portaria registra a chegada e o recebimento confere os documentos antes de chamar o caminhão para a doca.",
};

type Situacao = "concluido" | "em_doca" | "chegou" | "confirmado";

// Exemplo ilustrativo do quadro de docas (06h às 18h)
const HORA_INICIO = 6;
const HORA_FIM = 18;
const AGORA = 10.5;
const QUADRO: { doca: string; tipo: string; reservas: { de: number; ate: number; placa: string; quem: string; s: Situacao }[] }[] = [
  {
    doca: "Doca 1",
    tipo: "Recebimento",
    reservas: [
      { de: 6.5, ate: 8, placa: "RTA4F21", quem: "Grãos do Sul", s: "concluido" },
      { de: 8.5, ate: 11, placa: "QWE4R56", quem: "Vale Embalagens", s: "em_doca" },
      { de: 11.5, ate: 13, placa: "BRA2E19", quem: "Plasmar", s: "confirmado" },
    ],
  },
  {
    doca: "Doca 2",
    tipo: "Recebimento",
    reservas: [
      { de: 7, ate: 9.5, placa: "KJH7B42", quem: "Nutrivita", s: "concluido" },
      { de: 10, ate: 12, placa: "MNB3C90", quem: "Embalagens Sul", s: "chegou" },
      { de: 13, ate: 14.5, placa: "OPL5D31", quem: "Agro Norte", s: "confirmado" },
    ],
  },
  {
    doca: "Doca 3",
    tipo: "Expedição",
    reservas: [
      { de: 6, ate: 8, placa: "GHT1A07", quem: "Distribuidora Leste", s: "concluido" },
      { de: 9.5, ate: 11.5, placa: "ZXC8V64", quem: "Rápido Log", s: "em_doca" },
      { de: 14, ate: 16, placa: "LKJ6H28", quem: "Transvale", s: "confirmado" },
    ],
  },
  {
    doca: "Doca 4",
    tipo: "Recebimento",
    reservas: [
      { de: 8, ate: 10, placa: "TYU9S15", quem: "Cerealista Boa Safra", s: "concluido" },
      { de: 12, ate: 14, placa: "FDS2K73", quem: "Química Atlas", s: "confirmado" },
      { de: 15, ate: 17, placa: "WER4T88", quem: "Pallets Brasil", s: "confirmado" },
    ],
  },
];

const ESTILO: Record<Situacao, string> = {
  concluido: "bg-slate-200 text-slate-600",
  em_doca: "bg-cobalto text-white",
  chegou: "bg-amber-300 text-amber-950",
  confirmado: "border border-cobalto/30 bg-cobalto-claro text-cobalto-escuro",
};
const LEGENDA: [Situacao, string][] = [
  ["confirmado", "Agendado"],
  ["chegou", "No pátio"],
  ["em_doca", "Na doca"],
  ["concluido", "Concluído"],
];

const pct = (h: number) => ((h - HORA_INICIO) / (HORA_FIM - HORA_INICIO)) * 100;
const horas = Array.from({ length: (HORA_FIM - HORA_INICIO) / 2 + 1 }, (_, i) => HORA_INICIO + i * 2);

const ETAPAS = [
  ["Fornecedor agenda", "Pelo link da sua unidade, escolhendo o horário livre. Sem login, sem telefonema."],
  ["Armazém aprova", "Com um clique, ou automático quando o horário está livre."],
  ["Portaria dá entrada", "Placa, motorista e foto do primeiro acesso. O caminhão entra na fila do pátio."],
  ["Recebimento confere os documentos", "COA, pedido do XML contra o ERP, flags e impostos. Com pendência, o caminhão não vai para a doca."],
  ["Operador chama para a doca", "Só as docas livres aparecem. A descarga e a conferência física ganham hora e responsável."],
  ["Lançamento e armazenamento", "O assistente lança, endereça e identifica os pallets. O protocolo sai pronto para imprimir."],
];

const RECURSOS: { titulo: string; texto: string }[] = [
  {
    titulo: "Conferência de documentos antes da doca",
    texto:
      "A lista de itens é sua. Quando algo não bate, o fiscal e o planejador veem o motivo no painel, e a doca fica livre para o próximo.",
  },
  {
    titulo: "Protocolo de recebimento",
    texto:
      "Início e fim da descarga, conferência, lançamento, endereçamento, identificação e armazenamento, cada um com hora e responsável.",
  },
  {
    titulo: "Tempos por etapa, sem planilha",
    texto: "Espera no pátio, tempo na doca e ciclo total com média, mediana e 9 em 10. Exporta em CSV.",
  },
  {
    titulo: "Estadia sob controle",
    texto: "Alerta quando o veículo passa do tempo combinado, antes de virar custo.",
  },
  {
    titulo: "Fornecedor que falta",
    texto: "Bloqueio automático depois de faltas seguidas, com exceção para quem você escolher.",
  },
  {
    titulo: "Ocorrências com dossiê",
    texto: "Divergências com fotos, repassadas ao fornecedor pelo planejador e guardadas no histórico.",
  },
];

function Quadro() {
  return (
    <figure className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_30px_80px_-40px_rgba(11,18,32,0.35)]">
      <div className="overflow-x-auto">
        <div className="min-w-[760px] p-4 sm:p-6">
          <div className="grid grid-cols-[110px_1fr] items-end gap-x-3 pb-2">
            <span className="text-sm font-semibold text-noite">Hoje</span>
            <div className="relative h-5 font-mono text-xs text-slate-500">
              {horas.map((h) => (
                <span key={h} className="absolute -translate-x-1/2" style={{ left: `${pct(h)}%` }}>
                  {String(h).padStart(2, "0")}h
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2">
            {QUADRO.map((linha) => (
              <div key={linha.doca} className="contents">
                <div className="flex flex-col justify-center">
                  <span className="text-sm font-semibold text-noite">{linha.doca}</span>
                  <span className="text-xs text-slate-500">{linha.tipo}</span>
                </div>
                <div className="relative h-14 rounded-lg bg-bruma">
                  {horas.slice(1, -1).map((h) => (
                    <span key={h} className="absolute inset-y-0 w-px bg-slate-200" style={{ left: `${pct(h)}%` }} />
                  ))}
                  {linha.reservas.map((r, i) => (
                    <div
                      key={r.placa}
                      className={`reserva absolute inset-y-1 flex flex-col justify-center overflow-hidden rounded-md px-2 text-xs ${ESTILO[r.s]}`}
                      style={{ left: `${pct(r.de)}%`, width: `${pct(r.ate) - pct(r.de)}%`, "--i": i } as React.CSSProperties}
                    >
                      <span className="font-mono font-semibold">{r.placa}</span>
                      <span className="truncate opacity-80">{r.quem}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-2 grid grid-cols-[110px_1fr] gap-x-3">
            <span />
            <div className="relative h-0">
              <div
                className="linha-agora absolute bottom-0 w-0.5 bg-noite"
                style={{ left: `${pct(AGORA)}%`, height: `${QUADRO.length * 64}px` }}
              />
            </div>
          </div>
        </div>
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-bruma px-4 py-3 text-xs text-slate-600 sm:px-6">
        <span>Exemplo ilustrativo do quadro de docas da unidade.</span>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {LEGENDA.map(([s, nome]) => (
            <li key={s} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`size-3 rounded-sm ${ESTILO[s]}`} />
              {nome}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

export default function Inicio() {
  return (
    <div className="bg-bruma text-noite">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-5 sm:px-8">
        <Link href="/" className="flex items-center gap-2.5" aria-label="AgendaDoca, página inicial">
          <Logo classe="bg-cobalto" />
          <span className="font-display text-xl font-bold tracking-tight">AgendaDoca</span>
        </Link>
        <nav aria-label="Principal" className="flex items-center gap-2 sm:gap-3">
          <a href="#fluxo" className="hidden rounded-lg px-3 py-2 text-sm font-medium hover:bg-white sm:block">
            Como funciona
          </a>
          <a href="#recursos" className="hidden rounded-lg px-3 py-2 text-sm font-medium hover:bg-white sm:block">
            Recursos
          </a>
          <Link href="/painel" className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-white">
            Entrar
          </Link>
          <Link
            href="/cadastro"
            className="inline-flex min-h-10 items-center rounded-lg bg-noite px-4 text-sm font-semibold text-white hover:bg-black"
          >
            Criar conta
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-8 sm:pb-24 sm:pt-16">
          <h1 className="max-w-3xl font-display text-[2.6rem] font-extrabold leading-[1.02] tracking-tight sm:text-6xl lg:text-7xl">
            Caminhão com hora marcada, doca sem fila.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-600">
            Fornecedores agendam por um link. O armazém aprova, a portaria registra a chegada e o recebimento confere os documentos antes de
            chamar o caminhão para a doca.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/cadastro"
              className="inline-flex min-h-12 items-center rounded-lg bg-cobalto px-6 font-semibold text-white hover:bg-cobalto-escuro"
            >
              Criar conta grátis
            </Link>
            <Link
              href="/agendar/cd-principal"
              className="inline-flex min-h-12 items-center rounded-lg border border-slate-300 bg-white px-6 font-semibold hover:bg-bruma"
            >
              Ver o link do fornecedor
            </Link>
          </div>

          <div className="mt-14">
            <Quadro />
          </div>
        </section>

        <section id="fluxo" className="scroll-mt-4 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8 sm:py-24">
            <h2 className="max-w-2xl font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
              Da reserva ao pallet armazenado
            </h2>
            <p className="mt-4 max-w-xl text-lg text-slate-600">
              Cada passo tem um responsável e fica registrado com a hora. Quem chega depois enxerga o que já foi feito.
            </p>
            <ol className="mt-12 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {ETAPAS.map(([titulo, texto], i) => (
                <li key={titulo} className="flex gap-4 border-t-2 border-noite pt-4">
                  <span className="font-mono text-sm font-semibold text-cobalto">{i + 1}</span>
                  <div>
                    <h3 className="font-display text-lg font-bold leading-snug">{titulo}</h3>
                    <p className="mt-1.5 text-[15px] leading-relaxed text-slate-600">{texto}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="recursos" className="scroll-mt-4">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-8 sm:py-24 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
            <div className="lg:sticky lg:top-8 lg:self-start">
              <h2 className="font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
                O que a operação deixa de fazer à mão
              </h2>
              <p className="mt-4 max-w-md text-lg text-slate-600">
                Check-in em planilha, aviso por mensagem e KPI digitado depois do turno viram registro automático.
              </p>
            </div>
            <dl className="divide-y divide-slate-300 border-y border-slate-300">
              {RECURSOS.map((r) => (
                <div key={r.titulo} className="grid gap-1 py-5 sm:grid-cols-[1fr_1.4fr] sm:gap-8">
                  <dt className="font-display text-lg font-bold leading-snug">{r.titulo}</dt>
                  <dd className="text-[15px] leading-relaxed text-slate-600">{r.texto}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="bg-noite text-white">
          <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-16 sm:px-8 sm:py-20 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h2 className="max-w-xl font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
                Comece com uma unidade e um link.
              </h2>
              <p className="mt-4 max-w-lg text-lg text-slate-300">
                Cadastre as docas e os horários, mande o link aos fornecedores e acompanhe o dia pelo painel.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/cadastro"
                className="inline-flex min-h-12 items-center rounded-lg bg-cobalto px-6 font-semibold text-white hover:bg-[#4A70FF]"
              >
                Criar conta grátis
              </Link>
              <Link
                href="/painel"
                className="inline-flex min-h-12 items-center rounded-lg border border-white/30 px-6 font-semibold hover:bg-white/10"
              >
                Entrar no painel
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-noite text-sm text-slate-400">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-6 sm:px-8">
          <span>AgendaDoca</span>
          <Link href="/agendar/cd-principal" className="hover:text-white">
            Link de agendamento de exemplo
          </Link>
        </div>
      </footer>
    </div>
  );
}
