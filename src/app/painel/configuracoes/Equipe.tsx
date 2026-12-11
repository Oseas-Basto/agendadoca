"use client";

import { useState } from "react";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { FUSO } from "@/lib/datas";
import { DESCRICOES_PAPEL, NOMES_PAPEL } from "@/lib/papeis-ui";
import type { Papel } from "@/lib/papel";
import { cancelarConvite, convidar, salvarMembro } from "./actions";
import { CopiarConvite } from "./CopiarConvite";

type Membro = { id: string; nome: string; email: string; papel: Papel; ativo: boolean };
type Convite = { id: string; email: string; papel: Papel; token: string; expira_em: string };

const PAPEIS: Papel[] = ["admin", "planejador", "operador", "fiscal", "assistente", "portaria"];

/** Selo colorido do papel, só com as cores da paleta aço e gelo. */
const SELO_PAPEL: Record<Papel, string> = {
  admin: "bg-ink text-white",
  planejador: "bg-marca text-white",
  operador: "bg-nevoa text-white",
  portaria: "bg-gelo text-ink",
  fiscal: "bg-ceu text-marca",
  assistente: "border border-linha bg-white text-ink",
};

/** Iniciais do nome para o avatar (ex.: "Maria Silva" → "MS"). */
function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "?";
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
}

function quando(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function CartaoMembro({
  membro,
  souEu,
  editando,
  onEditar,
  onFechar,
}: {
  membro: Membro;
  souEu: boolean;
  editando: boolean;
  onEditar: () => void;
  onFechar: () => void;
}) {
  const [papel, setPapel] = useState<Papel>(membro.papel);

  return (
    <article className={`cartao p-4 sm:p-5 ${membro.ativo ? "" : "opacity-75"}`}>
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-marca-claro text-base font-bold text-marca"
        >
          {iniciais(membro.nome)}
        </span>
        <div className="flex min-w-40 flex-[3_1_220px] flex-col gap-1">
          <span className="font-semibold">
            {membro.nome}
            {souEu ? " (você)" : ""}
          </span>
          <span className="text-sm text-apagado [overflow-wrap:anywhere]">{membro.email}</span>
          <span className="flex flex-wrap gap-2 pt-1">
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${SELO_PAPEL[membro.papel]}`}>
              {NOMES_PAPEL[membro.papel]}
            </span>
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                membro.ativo ? "bg-green-100 text-green-900" : "bg-cinza text-apagado"
              }`}
            >
              {membro.ativo ? "Ativo" : "Inativo"}
            </span>
          </span>
        </div>
        {souEu ? (
          <span className="max-w-44 text-xs text-apagado">Outro administrador muda o seu papel.</span>
        ) : editando ? (
          <button type="button" onClick={onFechar} className="btn-claro min-h-11 text-sm">
            Cancelar
          </button>
        ) : (
          <button type="button" onClick={onEditar} className="btn-claro min-h-11 text-sm">
            Editar
          </button>
        )}
      </div>

      {editando && !souEu && (
        <form action={salvarMembro} className="mt-4 flex flex-col gap-3 border-t border-linha pt-4">
          <input type="hidden" name="id" value={membro.id} />
          <label className="rotulo">
            Papel
            <select name="papel" value={papel} onChange={(e) => setPapel(e.target.value as Papel)} className="campo">
              {PAPEIS.map((p) => (
                <option key={p} value={p}>
                  {NOMES_PAPEL[p]}
                </option>
              ))}
            </select>
            <span className="text-xs font-normal text-apagado">{DESCRICOES_PAPEL[papel]}</span>
          </label>
          <label className="flex min-h-11 items-center gap-3 text-[15px]">
            <input type="checkbox" name="ativo" defaultChecked={membro.ativo} className="h-5 w-5 accent-marca" />
            Ativo
            <span className="text-xs font-normal text-apagado">Desative em vez de apagar: o histórico continua.</span>
          </label>
          <div>
            <BotaoEnviar classe="btn-claro min-h-12">Salvar</BotaoEnviar>
          </div>
        </form>
      )}
    </article>
  );
}

export function Equipe({
  membros,
  convites,
  nomeEmpresa,
  usuarioId,
}: {
  membros: Membro[];
  convites: Convite[];
  nomeEmpresa: string;
  usuarioId: string;
}) {
  const [busca, setBusca] = useState("");
  const [filtroPapel, setFiltroPapel] = useState<"todos" | Papel>("todos");
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [mostrarConvite, setMostrarConvite] = useState(false);
  const [papelConvite, setPapelConvite] = useState<Papel>("operador");

  const termo = busca.trim().toLowerCase();
  const visiveis = membros.filter((m) => {
    if (filtroPapel !== "todos" && m.papel !== filtroPapel) return false;
    if (!termo) return true;
    return m.nome.toLowerCase().includes(termo) || m.email.toLowerCase().includes(termo);
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setMostrarConvite((v) => !v)}
          className="btn-escuro min-h-12"
          aria-expanded={mostrarConvite}
        >
          {mostrarConvite ? "Fechar convite" : "+ Convidar pessoa"}
        </button>
        <span className="text-sm text-apagado">
          {visiveis.length} de {membros.length} {membros.length === 1 ? "pessoa" : "pessoas"}
        </span>
      </div>

      {mostrarConvite && (
        <form action={convidar} className="flex flex-col gap-3 rounded-xl border border-dashed border-[#9CA3AF] p-5">
          <label className="rotulo">
            Convidar por e-mail
            <input name="email" type="email" required maxLength={200} placeholder="pessoa@empresa.com.br" className="campo" />
          </label>
          <label className="rotulo">
            Papel
            <select
              name="papel"
              value={papelConvite}
              onChange={(e) => setPapelConvite(e.target.value as Papel)}
              className="campo"
            >
              {PAPEIS.map((p) => (
                <option key={p} value={p}>
                  {NOMES_PAPEL[p]}
                </option>
              ))}
            </select>
            <span className="text-xs font-normal text-apagado">{DESCRICOES_PAPEL[papelConvite]}</span>
          </label>
          <div>
            <BotaoEnviar classe="btn-escuro min-h-12" pendente="Criando…">
              + Criar convite
            </BotaoEnviar>
          </div>
          <p className="text-xs text-apagado">
            O convite gera um link que vale 7 dias. Envie pelo WhatsApp ou e-mail: a pessoa cria a senha com esse e-mail e já
            entra com o papel escolhido.
          </p>
        </form>
      )}

      <div className="flex flex-wrap gap-3">
        <label className="rotulo min-w-48 flex-[3_1_220px]">
          Buscar na equipe
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Nome ou e-mail"
            aria-label="Buscar por nome ou e-mail"
            className="campo"
          />
        </label>
        <label className="rotulo w-52">
          Papel
          <select value={filtroPapel} onChange={(e) => setFiltroPapel(e.target.value as "todos" | Papel)} className="campo">
            <option value="todos">Todos os papéis</option>
            {PAPEIS.map((p) => (
              <option key={p} value={p}>
                {NOMES_PAPEL[p]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-3">
        {visiveis.length === 0 && (
          <p className="cartao p-5 text-apagado">
            Ninguém encontrado com essa busca. Limpe a busca ou escolha outro papel.
          </p>
        )}
        {visiveis.map((m) => (
          <CartaoMembro
            key={m.id}
            membro={m}
            souEu={m.id === usuarioId}
            editando={editandoId === m.id}
            onEditar={() => setEditandoId(m.id)}
            onFechar={() => setEditandoId(null)}
          />
        ))}
      </div>

      {convites.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-apagado">Convites pendentes</h3>
          {convites.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[#9CA3AF] p-4">
              <div className="flex min-w-0 flex-col">
                <span className="font-semibold [overflow-wrap:anywhere]">{c.email}</span>
                <span className="text-sm text-apagado">
                  {NOMES_PAPEL[c.papel]} · vale até {quando(c.expira_em)}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <CopiarConvite token={c.token} empresa={nomeEmpresa} />
                <form action={cancelarConvite}>
                  <input type="hidden" name="id" value={c.id} />
                  <BotaoEnviar classe="btn border border-red-700 bg-white text-sm text-red-800 hover:bg-red-50" pendente="Cancelando…">
                    Cancelar
                  </BotaoEnviar>
                </form>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
