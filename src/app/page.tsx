import Link from "next/link";
import { Logo } from "@/components/Logo";

export const metadata = {
  title: "AgendaDoca · Do agendamento ao recebimento | BasTec",
  description:
    "O AgendaDoca organiza a chegada dos caminhões e todo o recebimento do armazém: o fornecedor agenda por um link, a portaria registra a entrada, o fiscal confere os documentos antes da doca e a equipe acompanha cada etapa em tempo real.",
  openGraph: {
    title: "AgendaDoca · Do agendamento ao pallet armazenado",
    description:
      "Agendamento de docas, portaria, conferência fiscal e recebimento num fluxo único, com responsável e hora em cada etapa. Uma solução BasTec para armazéns e centros de distribuição.",
    type: "website",
  },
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
  concluido: "bg-gelo text-noite",
  em_doca: "bg-aco text-white",
  chegou: "bg-amber-300 text-amber-950",
  confirmado: "border border-gelo bg-ceu text-aco",
};
const LEGENDA: [Situacao, string][] = [
  ["confirmado", "Agendado"],
  ["chegou", "No pátio"],
  ["em_doca", "Na doca"],
  ["concluido", "Concluído"],
];

const pct = (h: number) => ((h - HORA_INICIO) / (HORA_FIM - HORA_INICIO)) * 100;
const horas = Array.from({ length: (HORA_FIM - HORA_INICIO) / 2 + 1 }, (_, i) => HORA_INICIO + i * 2);

const DIFERENCIAIS: { titulo: string; texto: string }[] = [
  {
    titulo: "Status para todos, ação só do dono",
    texto:
      "Portaria, fiscal, operador e planejador veem o mesmo dia na Agenda do dia. O botão de agir aparece só para quem é responsável pela etapa.",
  },
  {
    titulo: "Documento conferido antes da doca",
    texto:
      "Pendência fiscal não ocupa doca. O caminhão só é chamado depois que o fiscal libera, e o motivo da divergência fica visível para quem precisa resolver.",
  },
  {
    titulo: "Fornecedor sem fricção",
    texto:
      "Link permanente da unidade com código enviado ao e-mail do fornecedor. Ele agenda, acompanha e cadastra as transportadoras dele, sem instalar nada.",
  },
  {
    titulo: "Registro que vira gestão",
    texto:
      "Tempos de espera e de doca, faltas, ocorrências com fotos e protocolo de recebimento, sem digitar KPI depois do turno.",
  },
];

const ETAPAS = [
  [
    "Fornecedor agenda",
    "Pelo link da unidade, com código enviado ao e-mail dele, escolhendo um horário livre. Sem login e sem telefonema.",
  ],
  [
    "Portaria dá entrada",
    "Placa, motorista e foto no check-in. O caminhão entra na fila do pátio com a hora de chegada registrada.",
  ],
  [
    "Fiscal confere os documentos",
    "Nota, pedido e impostos conferidos numa tela própria, entre a portaria e o recebimento. Com divergência, a doca continua livre.",
  ],
  [
    "Operador chama para a doca",
    "Só as docas livres aparecem, na ordem de espera. A chamada aparece no painel de TV do pátio.",
  ],
  [
    "Recebimento confere a carga",
    "Descarga e conferência física com início, fim e responsável. Divergências são registradas com fotos no dossiê da ocorrência.",
  ],
  [
    "Lançamento e armazenamento",
    "Lançamento no ERP, identificação e endereçamento dos pallets, com o protocolo de recebimento pronto para imprimir.",
  ],
];

const PAPEIS: { papel: string; titulo: string; texto: string }[] = [
  {
    papel: "Planejador",
    titulo: "Fornecedores sob controle",
    texto:
      "Cadastra fornecedores pelo CNPJ, gera o link de agendamento e resolve pendências e ocorrências dos fornecedores dele.",
  },
  {
    papel: "Portaria",
    titulo: "Entrada sem papel",
    texto:
      "Check-in com foto e fila do pátio organizada por tempo de espera, sem ligar para o armazém a cada caminhão que chega.",
  },
  {
    papel: "Fiscal",
    titulo: "Documentos antes da doca",
    texto:
      "Fila própria de conferência, com alertas da nota e duas saídas claras: liberar para o recebimento ou marcar pendência.",
  },
  {
    papel: "Operador e assistente",
    titulo: "Recebimento conduzido",
    texto:
      "Chamada para a doca, conferência, lançamento e armazenamento, um próximo clique de cada vez, sem handoff verbal.",
  },
  {
    papel: "Fornecedor",
    titulo: "Agenda sem instalar nada",
    texto:
      "Link e código por e-mail para agendar, remarcar e acompanhar, enxergando somente os próprios agendamentos e transportadoras.",
  },
  {
    papel: "Gestão",
    titulo: "O dia inteiro numa tela",
    texto:
      "Quem está com cada trabalho, há quanto tempo, onde estão as pendências e como a operação performou no dia.",
  },
];

const RECURSOS: { titulo: string; texto: string }[] = [
  {
    titulo: "Agenda do dia por papel",
    texto:
      "Depois da portaria, tudo é gerenciado pela Agenda do dia. Cada acesso abre a própria fila no topo e acompanha o status de todas as etapas.",
  },
  {
    titulo: "Painel de TV do pátio",
    texto:
      "Quem aguarda e quem deve se dirigir à doca, em tela grande para motoristas e equipe. Telefone nunca aparece no painel.",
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
    titulo: "Estadia e faltas sob controle",
    texto:
      "Alerta quando o veículo passa do tempo combinado e bloqueio de fornecedor depois de faltas seguidas, com exceção para quem você escolher.",
  },
  {
    titulo: "Ocorrências com dossiê",
    texto:
      "Divergências com fotos, repassadas ao fornecedor pelo planejador e guardadas no histórico do recebimento.",
  },
];

const PERGUNTAS: { pergunta: string; resposta: string }[] = [
  {
    pergunta: "O fornecedor precisa criar conta ou instalar aplicativo?",
    resposta:
      "Não. Ele usa o link permanente da sua unidade e um código enviado ao e-mail cadastrado. O código vale para o dia e ele só enxerga os próprios agendamentos.",
  },
  {
    pergunta: "Preciso trocar o ERP da empresa?",
    resposta:
      "Não. O AgendaDoca organiza agendamento, portaria e recebimento e registra o lançamento, conferindo os documentos contra o ERP que a sua empresa já usa.",
  },
  {
    pergunta: "Atende mais de uma empresa ou unidade?",
    resposta:
      "Sim, com isolamento de dados: cada empresa cliente, cada planejador e cada fornecedor enxergam somente o que é deles.",
  },
  {
    pergunta: "E expedição e armazenamento?",
    resposta:
      "O AgendaDoca nasceu no agendamento e no recebimento e está crescendo para uma solução completa do armazém, com módulos de expedição e armazenamento em evolução.",
  },
];

function Quadro() {
  return (
    <figure className="overflow-hidden rounded-2xl border border-gelo bg-white shadow-[0_30px_80px_-40px_rgba(11,18,32,0.35)]">
      <div className="overflow-x-auto">
        <div className="min-w-[760px] p-4 sm:p-6">
          <div className="grid grid-cols-[110px_1fr] items-end gap-x-3 pb-2">
            <span className="text-sm font-semibold text-noite">Agenda do dia · Docas da unidade</span>
            <div className="relative h-5 font-mono text-xs text-aco">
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
                  <span className="text-xs text-aco">{linha.tipo}</span>
                </div>
                <div className="relative h-14 rounded-lg bg-ceu">
                  {horas.slice(1, -1).map((h) => (
                    <span key={h} className="absolute inset-y-0 w-px bg-white/70" style={{ left: `${pct(h)}%` }} />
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
      <figcaption className="flex flex-wrap items-center justify-between gap-3 border-t border-gelo bg-ceu px-4 py-3 text-xs text-aco sm:px-6">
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

function SecaoTitulo({ rotulo, titulo, texto }: { rotulo: string; titulo: string; texto?: string }) {
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-aco">{rotulo}</p>
      <h2 className="mt-3 max-w-2xl font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
        {titulo}
      </h2>
      {texto ? <p className="mt-4 max-w-2xl text-lg leading-relaxed text-aco">{texto}</p> : null}
    </div>
  );
}

export default function Inicio() {
  return (
    <div className="bg-ceu text-noite">
      <header className="border-b border-gelo bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5" aria-label="AgendaDoca, página inicial">
            <Logo />
            <span className="leading-tight">
              <span className="block font-display text-xl font-bold tracking-tight">AgendaDoca</span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-aco">
                uma solução BasTec
              </span>
            </span>
          </Link>
          <nav aria-label="Principal" className="flex items-center gap-1 sm:gap-2">
            <a href="#o-que-e" className="hidden rounded-lg px-3 py-2 text-sm font-medium hover:bg-ceu lg:block">
              O que é
            </a>
            <a href="#fluxo" className="hidden rounded-lg px-3 py-2 text-sm font-medium hover:bg-ceu sm:block">
              Como funciona
            </a>
            <a href="#para-quem" className="hidden rounded-lg px-3 py-2 text-sm font-medium hover:bg-ceu lg:block">
              Para quem
            </a>
            <a href="#recursos" className="hidden rounded-lg px-3 py-2 text-sm font-medium hover:bg-ceu sm:block">
              Recursos
            </a>
            <Link href="/painel" className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-ceu">
              Entrar
            </Link>
            <Link
              href="/cadastro"
              className="fundo-marca inline-flex min-h-10 items-center rounded-lg px-4 text-sm font-semibold text-white hover:opacity-90"
            >
              Criar conta
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-8 sm:pb-24 sm:pt-20">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-aco">
            Para armazéns e centros de distribuição
          </p>
          <h1 className="mt-4 max-w-3xl font-display text-[2.6rem] font-extrabold leading-[1.02] tracking-tight sm:text-6xl lg:text-7xl">
            Do agendamento ao pallet armazenado, sem fila e sem planilha.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-aco">
            O AgendaDoca organiza a chegada dos caminhões e todo o recebimento da sua unidade: o fornecedor agenda
            por um link, a portaria registra a entrada, o fiscal confere os documentos antes da doca e a equipe
            acompanha cada etapa em tempo real, com responsável e hora.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/cadastro"
              className="fundo-marca inline-flex min-h-12 items-center rounded-lg px-6 font-semibold text-white hover:opacity-90"
            >
              Criar conta
            </Link>
            <a
              href="#fluxo"
              className="inline-flex min-h-12 items-center rounded-lg border border-gelo bg-white px-6 font-semibold hover:bg-ceu"
            >
              Ver como funciona
            </a>
          </div>
          <ul className="mt-8 flex flex-wrap gap-2 text-sm font-medium text-noite">
            {[
              "Fornecedor agenda sem instalar nada",
              "Cada empresa vê só os seus dados",
              "Painel de TV para o pátio",
            ].map((item) => (
              <li key={item} className="rounded-full border border-gelo bg-white px-3.5 py-1.5">
                {item}
              </li>
            ))}
          </ul>

          <div className="mt-14">
            <Quadro />
          </div>
        </section>

        <section id="o-que-e" className="scroll-mt-4 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8 sm:py-24">
            <SecaoTitulo
              rotulo="O que é o AgendaDoca"
              titulo="Não é só controle de pátio. É o fluxo inteiro do recebimento."
              texto="Hoje a operação vive de telefonema, mensagem e planilha: ninguém sabe quem está com o trabalho, a doca fica ocupada com documento pendente e o fornecedor espera sem previsão. O AgendaDoca coloca cada caminhão num fluxo único, visível para toda a equipe, em que cada etapa tem dono, hora e próximo passo."
            />
            <div className="mt-12 grid gap-4 sm:grid-cols-2">
              {DIFERENCIAIS.map((d) => (
                <article key={d.titulo} className="rounded-2xl border border-gelo bg-ceu p-6">
                  <h3 className="font-display text-lg font-bold leading-snug">{d.titulo}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-aco">{d.texto}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="fluxo" className="scroll-mt-4">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8 sm:py-24">
            <SecaoTitulo
              rotulo="Como funciona"
              titulo="Da reserva ao pallet armazenado"
              texto="Cada passo tem um responsável e fica registrado com a hora. Quem chega depois enxerga o que já foi feito, sem perguntar no rádio."
            />
            <ol className="mt-12 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {ETAPAS.map(([titulo, texto], i) => (
                <li key={titulo} className="flex gap-4 border-t-2 border-noite pt-4">
                  <span className="font-mono text-sm font-semibold text-aco">{String(i + 1).padStart(2, "0")}</span>
                  <div>
                    <h3 className="font-display text-lg font-bold leading-snug">{titulo}</h3>
                    <p className="mt-1.5 text-[15px] leading-relaxed text-aco">{texto}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="para-quem" className="scroll-mt-4 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8 sm:py-24">
            <SecaoTitulo
              rotulo="Para quem"
              titulo="Cada papel abre a sua fila"
              texto="A mesma Agenda do dia para todo mundo, filtrada pelo acesso de cada pessoa. O status de cada etapa é visível para todos e a ação fica só com o dono da etapa."
            />
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {PAPEIS.map((p) => (
                <article key={p.papel} className="rounded-2xl border border-gelo bg-ceu p-6">
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-aco">{p.papel}</p>
                  <h3 className="mt-2 font-display text-lg font-bold leading-snug">{p.titulo}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-aco">{p.texto}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="recursos" className="scroll-mt-4">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-8 sm:py-24 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
            <div className="lg:sticky lg:top-8 lg:self-start">
              <SecaoTitulo
                rotulo="Recursos"
                titulo="O que a operação deixa de fazer à mão"
                texto="Check-in em planilha, aviso por mensagem e KPI digitado depois do turno viram registro automático do fluxo."
              />
            </div>
            <dl className="divide-y divide-gelo border-y border-gelo">
              {RECURSOS.map((r) => (
                <div key={r.titulo} className="grid gap-1 py-5 sm:grid-cols-[1fr_1.4fr] sm:gap-8">
                  <dt className="font-display text-lg font-bold leading-snug">{r.titulo}</dt>
                  <dd className="text-[15px] leading-relaxed text-aco">{r.texto}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="scroll-mt-4 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-8 sm:py-24">
            <SecaoTitulo rotulo="Perguntas frequentes" titulo="Antes de começar" />
            <div className="mt-10 divide-y divide-gelo border-y border-gelo">
              {PERGUNTAS.map((p) => (
                <div key={p.pergunta} className="grid gap-1 py-5 sm:grid-cols-[1fr_1.4fr] sm:gap-8">
                  <h3 className="font-display text-lg font-bold leading-snug">{p.pergunta}</h3>
                  <p className="text-[15px] leading-relaxed text-aco">{p.resposta}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="fundo-marca text-white">
          <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-16 sm:px-8 sm:py-20 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h2 className="max-w-xl font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
                Comece com uma unidade e um link.
              </h2>
              <p className="mt-4 max-w-lg text-lg text-gelo">
                Cadastre as docas e os horários, envie o link aos fornecedores e acompanhe o dia pelo painel.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/cadastro"
                className="inline-flex min-h-12 items-center rounded-lg bg-ceu px-6 font-semibold text-noite hover:bg-white"
              >
                Criar conta
              </Link>
              <Link
                href="/painel"
                className="inline-flex min-h-12 items-center rounded-lg border border-gelo/50 px-6 font-semibold hover:bg-white/10"
              >
                Entrar no painel
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="fundo-marca text-sm text-gelo">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-6 sm:px-8">
          <span>
            <span className="font-semibold text-white">AgendaDoca</span> · uma solução BasTec
          </span>
          <span>Agendamento, portaria e recebimento para armazéns</span>
        </div>
      </footer>
    </div>
  );
}
