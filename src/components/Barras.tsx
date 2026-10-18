/** Gráfico de colunas simples (uma série), com valor no hover e tabela acessível. */
export function Colunas({
  titulo,
  dados,
  unidade = "",
}: {
  titulo: string;
  dados: { rotulo: string; valor: number; dica?: string }[];
  unidade?: string;
}) {
  const max = Math.max(1, ...dados.map((d) => d.valor));
  const pico = dados.reduce((m, d) => (d.valor > m.valor ? d : m), dados[0] ?? { rotulo: "", valor: 0 });
  // Rótulos do eixo: no máximo ~12 para não encavalar
  const passo = Math.max(1, Math.ceil(dados.length / 12));
  return (
    <figure className="cartao flex flex-col gap-3 p-4">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold">{titulo}</span>
        {pico.valor > 0 && (
          <span className="text-xs text-apagado">
            Pico: {pico.rotulo} · {pico.valor}
            {unidade}
          </span>
        )}
      </figcaption>
      {dados.length === 0 ? (
        <p className="py-8 text-center text-sm text-apagado">Sem dados no período.</p>
      ) : (
        <div className="flex h-40 items-end gap-[2px] border-b border-linha" role="img" aria-label={`${titulo}: veja a tabela abaixo`}>
          {dados.map((d) => (
            <div key={d.rotulo} className="group relative flex h-full flex-1 items-end justify-center">
              <div
                className="w-full max-w-6 rounded-t bg-marca transition-opacity group-hover:opacity-80"
                style={{ height: `${(d.valor / max) * 100}%`, minHeight: d.valor > 0 ? 2 : 0 }}
              />
              <span className="pointer-events-none absolute bottom-full mb-1 hidden whitespace-nowrap rounded bg-ink px-2 py-1 text-xs text-white group-hover:block">
                {d.dica ?? d.rotulo}: {d.valor}
                {unidade}
              </span>
            </div>
          ))}
        </div>
      )}
      {dados.length > 0 && (
        <div className="flex gap-[2px] text-[10px] text-apagado" aria-hidden="true">
          {dados.map((d, i) => (
            <span key={d.rotulo} className="flex-1 truncate text-center">
              {i % passo === 0 ? d.rotulo : ""}
            </span>
          ))}
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-apagado">Ver tabela</summary>
        <table className="mt-2 w-full text-left">
          <tbody>
            {dados.map((d) => (
              <tr key={d.rotulo} className="border-b border-linha">
                <td className="py-1">{d.dica ?? d.rotulo}</td>
                <td className="py-1 text-right font-mono">
                  {d.valor}
                  {unidade}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Barras horizontais (uma série) com o valor na ponta. */
export function BarrasHorizontais({ titulo, dados }: { titulo: string; dados: { rotulo: string; valor: number }[] }) {
  const max = Math.max(1, ...dados.map((d) => d.valor));
  return (
    <figure className="cartao flex flex-col gap-3 p-4">
      <figcaption className="font-semibold">{titulo}</figcaption>
      {dados.length === 0 ? (
        <p className="py-6 text-center text-sm text-apagado">Sem dados no período.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {dados.map((d) => (
            <li key={d.rotulo} className="grid grid-cols-[minmax(0,10rem)_1fr] items-center gap-3 text-sm">
              <span className="truncate" title={d.rotulo}>
                {d.rotulo}
              </span>
              <span className="flex items-center gap-2">
                <span className="h-4 rounded-r bg-marca" style={{ width: `${(d.valor / max) * 100}%`, minWidth: 2 }} />
                <span className="font-mono text-xs">{d.valor}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}
