"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { NotaFiscal } from "@/lib/tipos";
import { EscolhaMotorista, salvarMemoria, type Escolha } from "../../EscolhaMotorista";
import { NotasUpload, notasParaEnvio, problemaNasNotas, type ItemUpload } from "../../NotasUpload";

type Props = {
  slug: string;
  agendamentoId: string;
  empresaId: string;
  fornecedorId: string;
  inicial: Escolha & { placa: string };
  notas: NotaFiscal[];
};

function placaLimpa(s: string) {
  return s.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

function nomeDaNota(n: NotaFiscal): string {
  if (n.arquivo_tipo === "pdf") return `PDF · ${n.arquivo_nome ?? "arquivo"}`;
  if (n.numero) return `NF ${n.numero}${n.serie ? ` · série ${n.serie}` : ""}${n.emitente_nome ? ` · ${n.emitente_nome}` : ""}`;
  return n.arquivo_nome ?? "Nota";
}

/** Fornecedor informa transportadora, motorista e placa e mexe nos anexos depois de agendar. */
export function CompletarAgendamento({ slug, agendamentoId, empresaId, fornecedorId, inicial, notas }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();

  const [escolha, setEscolha] = useState<Escolha>({
    transportadoraId: inicial.transportadoraId,
    motoristaId: inicial.motoristaId,
  });
  const [placa, setPlaca] = useState(inicial.placa);
  const [novas, setNovas] = useState<ItemUpload[]>([]);
  const [remover, setRemover] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setErro(null);
    const p = placaLimpa(placa);
    if (p && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p)) return setErro("Placa inválida. Use o formato ABC1234 ou ABC1D23.");
    const problema = problemaNasNotas(novas);
    if (problema) return setErro(problema);

    setSalvando(true);
    const { error } = await supabase.rpc("completar_agendamento", {
      p_agendamento: agendamentoId,
      p_transportadora_id: escolha.transportadoraId,
      p_motorista_id: escolha.motoristaId,
      p_placa: p || null,
      p_notas: notasParaEnvio(novas),
      p_remover_notas: remover,
    });
    setSalvando(false);
    if (error) return setErro(error.message);
    if (escolha.transportadoraId) salvarMemoria(slug, fornecedorId, escolha);
    router.push(`/agendar/${slug}/agendamentos`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" aria-labelledby="veiculo">
        <h2 id="veiculo" className="text-lg font-semibold">
          Transportadora, motorista e placa
        </h2>
        <EscolhaMotorista slug={slug} empresaId={empresaId} fornecedorId={fornecedorId} valor={escolha} onChange={setEscolha} />
        <label className="rotulo">
          Placa do veículo
          <input
            className="campo font-mono uppercase"
            placeholder="ABC1D23"
            maxLength={8}
            autoComplete="off"
            value={placa}
            onChange={(e) => setPlaca(e.target.value)}
          />
        </label>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="anexos">
        <h2 id="anexos" className="text-lg font-semibold">
          Notas fiscais
        </h2>
        {notas.length > 0 && (
          <ul className="flex flex-col gap-2">
            {notas.map((n) => {
              const marcada = remover.includes(n.id);
              return (
                <li
                  key={n.id}
                  className={`flex min-w-0 items-center justify-between gap-3 rounded-lg border border-linha bg-white px-3 py-2 text-sm ${
                    marcada ? "opacity-60" : ""
                  }`}
                >
                  <span className={`min-w-0 [overflow-wrap:anywhere] ${marcada ? "line-through" : ""}`}>{nomeDaNota(n)}</span>
                  <button
                    type="button"
                    onClick={() => setRemover((r) => (marcada ? r.filter((x) => x !== n.id) : [...r, n.id]))}
                    className="btn-claro shrink-0 text-sm"
                  >
                    {marcada ? "Manter" : "Remover"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <NotasUpload empresaId={empresaId} fornecedorId={fornecedorId} itens={novas} onChange={setNovas} />
      </section>

      {erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {erro}
        </p>
      )}

      <button type="button" onClick={salvar} disabled={salvando} className="btn-marca min-h-[52px] text-[17px]">
        {salvando ? "Salvando…" : "Salvar"}
      </button>
    </div>
  );
}
