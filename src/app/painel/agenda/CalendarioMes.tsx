import Link from "next/link";

export type ContagemDia = { total: number; pendentes: number };

type Props = {
  mes: string; // "AAAA-MM"
  diaSelecionado: string; // "AAAA-MM-DD"
  hoje: string;
  contagem: Record<string, ContagemDia>;
};

const SEMANA = ["D", "S", "T", "Q", "Q", "S", "S"];

export function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

function nomeDoMes(mes: string): string {
  const s = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(`${mes}-01T12:00:00Z`),
  );
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Calendário do mês: cada dia leva à agenda daquele dia; dias com agendamento ficam destacados.
 * prefetch desligado de propósito: são 33 links para uma página dinâmica pesada;
 * pré-carregar todos disparava dezenas de renderizações (e consultas ao banco)
 * competindo com o clique, deixando a troca de dia/mês lenta.
 */
export function CalendarioMes({ mes, diaSelecionado, hoje, contagem }: Props) {
  const [ano, m] = mes.split("-").map(Number);
  const primeiroDiaSemana = new Date(Date.UTC(ano, m - 1, 1)).getUTCDay();
  const diasNoMes = new Date(Date.UTC(ano, m, 0)).getUTCDate();

  const celulas: (string | null)[] = [
    ...Array.from({ length: primeiroDiaSemana }, () => null),
    ...Array.from({ length: diasNoMes }, (_, i) => `${mes}-${String(i + 1).padStart(2, "0")}`),
  ];
  while (celulas.length % 7 !== 0) celulas.push(null);

  const totalMes = Object.entries(contagem)
    .filter(([d]) => d.startsWith(mes))
    .reduce((s, [, c]) => s + c.total, 0);

  return (
    <section aria-label="Calendário" className="cartao flex w-full max-w-sm flex-[1_1_300px] flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          prefetch={false}
          href={`/painel/agenda?dia=${diaSelecionado}&mes=${somarMeses(mes, -1)}`}
          aria-label="Mês anterior"
          className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-chao"
        >
          ‹
        </Link>
        <div className="flex flex-col items-center">
          <span className="font-semibold">{nomeDoMes(mes)}</span>
          <span className="text-xs text-apagado">
            {totalMes} {totalMes === 1 ? "agendamento" : "agendamentos"}
          </span>
        </div>
        <Link
          prefetch={false}
          href={`/painel/agenda?dia=${diaSelecionado}&mes=${somarMeses(mes, 1)}`}
          aria-label="Próximo mês"
          className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-chao"
        >
          ›
        </Link>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center">
        {SEMANA.map((d, i) => (
          <span key={i} className="pb-1 text-xs font-semibold text-apagado" aria-hidden="true">
            {d}
          </span>
        ))}
        {celulas.map((dia, i) => {
          if (!dia) return <span key={`v${i}`} />;
          const c = contagem[dia];
          const selecionado = dia === diaSelecionado;
          const ehHoje = dia === hoje;
          const passado = dia < hoje;

          let estilo = "text-ink hover:bg-chao";
          if (c?.total) estilo = "bg-ceu text-noite hover:bg-gelo/50 font-semibold";
          if (selecionado) estilo = "bg-ink text-white font-semibold";

          const descricao = [
            new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", day: "numeric", month: "long" }).format(new Date(`${dia}T12:00:00Z`)),
            c?.total ? `${c.total} ${c.total === 1 ? "agendamento" : "agendamentos"}` : "sem agendamentos",
            c?.pendentes ? `${c.pendentes} aguardando aprovação` : null,
            ehHoje ? "hoje" : null,
          ]
            .filter(Boolean)
            .join(", ");

          return (
            <Link
              key={dia}
              prefetch={false}
              href={`/painel/agenda?dia=${dia}`}
              aria-label={descricao}
              aria-current={selecionado ? "date" : undefined}
              title={descricao}
              className={`relative flex h-11 flex-col items-center justify-center rounded-lg text-sm leading-none ${estilo} ${
                ehHoje && !selecionado ? "ring-2 ring-inset ring-marca" : ""
              } ${passado && !c?.total && !selecionado ? "text-[#9CA3AF]" : ""}`}
            >
              <span>{Number(dia.slice(8))}</span>
              {c?.total ? (
                <span className={`mt-0.5 font-mono text-[10px] ${selecionado ? "text-gelo" : "text-marca-escuro"}`}>
                  {c.total}
                </span>
              ) : null}
              {c?.pendentes ? (
                <span aria-hidden="true" className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-500" />
              ) : null}
            </Link>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-apagado">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-3 rounded bg-ceu" /> com agendamento
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-500" /> aguardando aprovação
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-3 rounded ring-2 ring-inset ring-marca" /> hoje
        </span>
      </div>
    </section>
  );
}
