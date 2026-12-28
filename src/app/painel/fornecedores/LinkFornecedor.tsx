"use client";

import { useActionState, useEffect, useState } from "react";
import { diaCurto, diaDoISO, haQuanto } from "@/lib/datas";
import { gerarLinkFornecedor, revogarLinkFornecedor, type EstadoLink } from "./actions";

type Props = {
  fornecedorId: string;
  fornecedorNome: string;
  empresaNome: string;
  /** E-mail do contato salvo: é para ele que o link é gerado. */
  emailContato: string | null;
  /** E-mail para onde o código do link ativo vai hoje (pode ser um antigo, ainda não sincronizado). */
  emailCodigo: string | null;
  /** Quando o link ativo foi gerado (ISO), ou null se não há link ativo. */
  linkAtivoDesde: string | null;
  /**
   * Caminho do link ativo (/f/…), para ficar visível e copiável. Null
   * quando não há link ativo ou ele foi gerado antes da migration 0032
   * (token não guardado — gerar um novo uma vez resolve).
   */
  linkCaminho: string | null;
  /** Última entrada com código (ISO), ou null se nunca entrou. */
  ultimoAcesso: string | null;
  /** false quando falta SUPABASE_SERVICE_ROLE_KEY no servidor. */
  configurado: boolean;
};

/**
 * Link permanente de acesso do fornecedor: fica sempre visível aqui para
 * copiar ou enviar no WhatsApp, gerar novo (revoga o anterior) e revogar.
 * O fornecedor abre o link e entra com o código enviado ao e-mail de
 * contato — sem senha.
 */
export function LinkFornecedor({
  fornecedorId,
  fornecedorNome,
  empresaNome,
  emailContato,
  emailCodigo,
  linkAtivoDesde,
  linkCaminho,
  ultimoAcesso,
  configurado,
}: Props) {
  const [estado, acaoGerar, gerando] = useActionState<EstadoLink, FormData>(gerarLinkFornecedor, {});
  const [origem, setOrigem] = useState("");
  const [copiado, setCopiado] = useState(false);
  useEffect(() => setOrigem(window.location.origin), []);

  const caminho = estado.caminho ?? linkCaminho;
  const link = caminho && origem ? `${origem}${caminho}` : null;
  const textoWhats =
    `Olá! Este é o link permanente para agendar entregas em ${empresaNome} pelo AgendaDoca: ${link}. ` +
    `Ao abrir, peça o código de acesso — ele chega no e-mail cadastrado da sua empresa e vale até o fim do dia.`;

  async function copiar() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setCopiado(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {!configurado && (
        <p className="rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-950">
          O link permanente precisa da variável SUPABASE_SERVICE_ROLE_KEY configurada no servidor.
        </p>
      )}

      {linkAtivoDesde ? (
        <p className="text-sm">
          ✓ Link ativo desde {diaCurto(diaDoISO(linkAtivoDesde))}
          {emailCodigo ? (
            <>
              {" "}
              · código enviado para <b className="[overflow-wrap:anywhere]">{emailCodigo}</b>
            </>
          ) : null}
          {ultimoAcesso ? <> · último acesso {haQuanto(ultimoAcesso)}</> : <> · ainda não entrou pelo link</>}
        </p>
      ) : (
        <p className="text-sm text-apagado">
          Nenhum link ativo.{" "}
          {emailContato
            ? "Gere o link e envie ao fornecedor: ele entra com o código enviado ao e-mail do contato, sem senha."
            : "Falta o e-mail do contato: cadastre no campo acima e salve para poder gerar o link."}
        </p>
      )}

      {link ? (
        <div className="flex flex-col gap-2">
          {estado.caminho && (
            <p className="text-sm font-semibold text-green-900">
              Link gerado para {fornecedorNome}
              {linkAtivoDesde ? " — o link anterior parou de funcionar" : ""}. Ele fica visível aqui para copiar
              quando precisar.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <input
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
              aria-label={`Link permanente de acesso de ${fornecedorNome}`}
              className="campo min-w-64 flex-1 font-mono text-xs"
            />
            <button type="button" onClick={copiar} className="btn-marca min-h-11 text-sm">
              {copiado ? "Copiado!" : "Copiar link"}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(textoWhats)}`}
              target="_blank"
              rel="noreferrer"
              className="btn-claro min-h-11 text-sm"
            >
              Enviar no WhatsApp
            </a>
          </div>
        </div>
      ) : (
        linkAtivoDesde && (
          <p className="rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-950">
            Este link foi gerado antes de ele ficar visível aqui. Gere um novo uma vez — o anterior para de
            funcionar — e o novo fica sempre disponível para copiar.
          </p>
        )
      )}
      {estado.erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {estado.erro}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <form action={acaoGerar}>
          <input type="hidden" name="fornecedor_id" value={fornecedorId} />
          <button type="submit" disabled={gerando || !configurado || !emailContato} className="btn-claro min-h-11 text-sm">
            {gerando ? "Gerando…" : linkAtivoDesde ? "Gerar novo link (revoga o atual)" : "Gerar link permanente"}
          </button>
        </form>
        {linkAtivoDesde && (
          <details className="relative">
            <summary className="btn min-h-11 cursor-pointer list-none border border-red-700 bg-white text-sm text-red-800 hover:bg-red-50">
              Revogar link…
            </summary>
            <form
              action={revogarLinkFornecedor}
              className="absolute left-0 z-10 mt-2 flex w-64 flex-col gap-2 rounded-xl border border-linha bg-white p-3 shadow-lg"
            >
              <input type="hidden" name="fornecedor_id" value={fornecedorId} />
              <span className="text-sm">
                {fornecedorNome} não vai mais entrar por este link. Os agendamentos já feitos continuam valendo.
                Confirmar?
              </span>
              <button type="submit" className="btn bg-red-700 text-sm text-white">
                Sim, revogar
              </button>
            </form>
          </details>
        )}
      </div>
      {linkAtivoDesde && !emailContato && (
        <p className="text-sm text-apagado">
          Para gerar um novo link, cadastre o e-mail do contato acima e salve.
        </p>
      )}
    </div>
  );
}
