"use client";

import { useActionState, useState } from "react";
import { CopiarConvite } from "../configuracoes/CopiarConvite";
import { convidarPlanejador, type EstadoConvitePlanejador } from "./actions";

/**
 * Fornecedor sem planejador responsável: botão "+ Cadastrar planejador"
 * que abre um formulário simples (e-mail) e cria o convite de equipe com
 * papel "planejador" sem sair da página. Ao aceitar o convite, a pessoa
 * já fica vinculada como responsável deste fornecedor.
 */
export function CadastrarPlanejador({
  fornecedorId,
  fornecedorNome,
  empresaNome,
}: {
  fornecedorId: string;
  fornecedorNome: string;
  empresaNome: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [estado, acao, enviando] = useActionState<EstadoConvitePlanejador, FormData>(convidarPlanejador, {});

  if (estado.token) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-green-200 bg-green-50 p-3">
        <p className="text-sm font-semibold text-green-900">
          Convite de planejador criado para {estado.email}. Copie o link e envie: ao aceitar, a pessoa já fica como
          planejador responsável de {fornecedorNome}. O link vale 7 dias.
        </p>
        <CopiarConvite token={estado.token} empresa={empresaNome} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <button
          type="button"
          onClick={() => setAberto((v) => !v)}
          aria-expanded={aberto}
          className="btn-claro min-h-11 text-sm"
        >
          {aberto ? "Fechar" : "+ Cadastrar planejador"}
        </button>
      </div>
      {aberto && (
        <form action={acao} className="flex flex-col gap-3 rounded-xl border border-dashed border-[#9CA3AF] p-4">
          <input type="hidden" name="fornecedor_id" value={fornecedorId} />
          <label className="rotulo">
            E-mail do planejador
            <input
              name="email"
              type="email"
              required
              maxLength={200}
              placeholder="planejador@empresa.com.br"
              className="campo"
            />
          </label>
          <div>
            <button type="submit" disabled={enviando} className="btn-marca min-h-11 text-sm">
              {enviando ? "Criando…" : "+ Criar convite de planejador"}
            </button>
          </div>
          <p className="text-xs text-apagado">
            Gera um link de convite que vale 7 dias, igual ao de Configurações → Equipe. Ao aceitar, a pessoa entra
            como planejador e já fica responsável por {fornecedorNome}.
          </p>
        </form>
      )}
      {estado.erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {estado.erro}
        </p>
      )}
    </div>
  );
}
