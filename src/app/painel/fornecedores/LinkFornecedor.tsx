"use client";

import { useActionState, useEffect, useState } from "react";
import { diaCurto, diaDoISO, haQuanto } from "@/lib/datas";
import { gerarLinkFornecedor, revogarLinkFornecedor, type EstadoLink } from "./actions";

type Props = {
  fornecedorId: string;
  fornecedorNome: string;
  empresaNome: string;
  emailAcesso: string | null;
  /** Quando o link ativo foi gerado (ISO), ou null se não há link ativo. */
  linkAtivoDesde: string | null;
  /** Última entrada com código (ISO), ou null se nunca entrou. */
  ultimoAcesso: string | null;
  /** false quando falta SUPABASE_SERVICE_ROLE_KEY no servidor. */
  configurado: boolean;
};

/**
 * Link permanente de acesso do fornecedor: gerar (mostra uma vez, para
 * copiar), gerar novo (revoga o anterior) e revogar. O fornecedor abre o
 * link e entra com o código enviado ao e-mail de acesso — sem senha.
 */
export function LinkFornecedor({
  fornecedorId,
  fornecedorNome,
  empresaNome,
  emailAcesso,
  linkAtivoDesde,
  ultimoAcesso,
  configurado,
}: Props) {
  const [estado, acaoGerar, gerando] = useActionState<EstadoLink, FormData>(gerarLinkFornecedor, {});
  const [origem, setOrigem] = useState("");
  const [copiado, setCopiado] = useState(false);
  useEffect(() => setOrigem(window.location.origin), []);

  const link = estado.caminho ? `${origem}${estado.caminho}` : null;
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
          {emailAcesso ? (
            <>
              {" "}
              · código enviado para <b className="[overflow-wrap:anywhere]">{emailAcesso}</b>
            </>
          ) : null}
          {ultimoAcesso ? <> · último acesso {haQuanto(ultimoAcesso)}</> : <> · ainda não entrou pelo link</>}
        </p>
      ) : (
        <p className="text-sm text-apagado">
          Nenhum link ativo.{" "}
          {emailAcesso
            ? "Gere o link e envie ao fornecedor: ele entra com o código enviado ao e-mail de acesso, sem senha."
            : "Cadastre o e-mail de acesso acima e salve para poder gerar o link."}
        </p>
      )}

      {link && (
        <div className="flex flex-col gap-2 rounded-lg border border-green-200 bg-green-50 p-3">
          <p className="text-sm font-semibold text-green-900">
            Link gerado para {fornecedorNome}. Copie e envie agora — por segurança, ele só aparece desta vez
            {linkAtivoDesde ? " e o link anterior parou de funcionar" : ""}.
          </p>
          <code className="rounded bg-white px-2 py-1 text-xs [overflow-wrap:anywhere]">{link}</code>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={copiar} className="btn-claro text-sm">
              {copiado ? "Copiado!" : "Copiar link"}
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(textoWhats)}`}
              target="_blank"
              rel="noreferrer"
              className="btn-claro text-sm"
            >
              Enviar no WhatsApp
            </a>
          </div>
        </div>
      )}
      {estado.erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {estado.erro}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <form action={acaoGerar}>
          <input type="hidden" name="fornecedor_id" value={fornecedorId} />
          <button type="submit" disabled={gerando || !configurado || !emailAcesso} className="btn-claro min-h-11 text-sm">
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
    </div>
  );
}
