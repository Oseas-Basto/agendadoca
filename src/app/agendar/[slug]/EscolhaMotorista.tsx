"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatarZap, soDigitos, zapComPais } from "@/lib/telefone";

type Transportadora = { id: string; nome: string; bloqueada: boolean };
type Motorista = { id: string; nome: string; whatsapp: string };

export type Escolha = { transportadoraId: string | null; motoristaId: string | null };

type Props = {
  slug: string;
  empresaId: string;
  fornecedorId: string;
  valor: Escolha;
  onChange: (v: Escolha) => void;
};

// Lembra a última escolha neste aparelho.
function chaveMemoria(slug: string, fornecedorId: string) {
  return `agendadoca:${slug}:${fornecedorId}:ultima-escolha`;
}
function lerMemoria(slug: string, fornecedorId: string): Escolha | null {
  try {
    const v = localStorage.getItem(chaveMemoria(slug, fornecedorId));
    return v ? (JSON.parse(v) as Escolha) : null;
  } catch {
    return null;
  }
}
export function salvarMemoria(slug: string, fornecedorId: string, escolha: Escolha) {
  try {
    localStorage.setItem(chaveMemoria(slug, fornecedorId), JSON.stringify(escolha));
  } catch {
    // navegação privada ou armazenamento bloqueado: segue sem lembrar
  }
}

export function EscolhaMotorista({ slug, empresaId, fornecedorId, valor, onChange }: Props) {
  const supabase = useMemo(() => createClient(), []);

  const [transportadoras, setTransportadoras] = useState<Transportadora[] | null>(null);
  const [motoristas, setMotoristas] = useState<Motorista[] | null>(null);
  const [novaTransp, setNovaTransp] = useState(false);
  const [novoMot, setNovoMot] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const [tNome, setTNome] = useState("");
  const [tCnpj, setTCnpj] = useState("");
  const [mNome, setMNome] = useState("");
  const [mZap, setMZap] = useState("");

  const { transportadoraId, motoristaId } = valor;
  const transpEscolhida = transportadoras?.find((t) => t.id === transportadoraId) ?? null;

  // A segurança por linha do banco devolve só as transportadoras e motoristas deste fornecedor.
  async function carregarTransportadoras(): Promise<Transportadora[]> {
    const { data, error } = await supabase
      .from("transportadoras")
      .select("id, nome, bloqueada")
      .eq("ativa", true)
      .order("nome");
    if (error) setErro("Não foi possível carregar as transportadoras.");
    const lista = (data as Transportadora[] | null) ?? [];
    setTransportadoras(lista);
    return lista;
  }

  async function carregarMotoristas(tId: string): Promise<Motorista[]> {
    setMotoristas(null);
    const { data, error } = await supabase
      .from("motoristas")
      .select("id, nome, whatsapp")
      .eq("transportadora_id", tId)
      .eq("ativo", true)
      .order("nome");
    if (error) setErro("Não foi possível carregar os motoristas.");
    const lista = (data as Motorista[] | null) ?? [];
    setMotoristas(lista);
    return lista;
  }

  useEffect(() => {
    carregarTransportadoras().then((lista) => {
      if (lista.length === 0) {
        setNovaTransp(true);
        return;
      }
      if (!transportadoraId) {
        const memoria = lerMemoria(slug, fornecedorId);
        const t = lista.find((x) => x.id === memoria?.transportadoraId && !x.bloqueada);
        if (t) onChange({ transportadoraId: t.id, motoristaId: memoria?.motoristaId ?? null });
        else if (lista.filter((x) => !x.bloqueada).length === 1) {
          onChange({ transportadoraId: lista.find((x) => !x.bloqueada)!.id, motoristaId: null });
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setNovoMot(false);
    if (!transportadoraId) {
      setMotoristas(null);
      return;
    }
    carregarMotoristas(transportadoraId).then((lista) => {
      if (lista.length === 0) setNovoMot(true);
      if (motoristaId && !lista.some((m) => m.id === motoristaId)) {
        onChange({ transportadoraId, motoristaId: null });
      } else if (!motoristaId && lista.length === 1) {
        onChange({ transportadoraId, motoristaId: lista[0].id });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transportadoraId]);

  async function cadastrarTransportadora() {
    setErro(null);
    if (tNome.trim().length < 2) return setErro("Informe o nome da transportadora.");
    if (soDigitos(tCnpj).length !== 14) return setErro("CNPJ precisa ter 14 números.");
    setSalvando(true);
    const { data, error } = await supabase
      .from("transportadoras")
      .insert({ empresa_id: empresaId, fornecedor_id: fornecedorId, nome: tNome.trim(), cnpj: soDigitos(tCnpj) })
      .select("id")
      .single();
    setSalvando(false);
    if (error) {
      return setErro(error.code === "23505" ? "Você já cadastrou uma transportadora com esse CNPJ." : "Não foi possível cadastrar.");
    }
    await carregarTransportadoras();
    setNovaTransp(false);
    setTNome("");
    setTCnpj("");
    onChange({ transportadoraId: (data as { id: string }).id, motoristaId: null });
  }

  async function cadastrarMotorista() {
    setErro(null);
    if (!transportadoraId) return setErro("Escolha a transportadora primeiro.");
    if (mNome.trim().length < 2) return setErro("Informe o nome do motorista.");
    if (soDigitos(mZap).length < 10) return setErro("Informe o WhatsApp do motorista com DDD.");
    setSalvando(true);
    const { data, error } = await supabase
      .from("motoristas")
      .insert({ empresa_id: empresaId, transportadora_id: transportadoraId, nome: mNome.trim(), whatsapp: zapComPais(mZap) })
      .select("id")
      .single();
    setSalvando(false);
    if (error) {
      return setErro(
        error.code === "23505" ? "Esse WhatsApp já está cadastrado nessa transportadora." : "Não foi possível cadastrar.",
      );
    }
    await carregarMotoristas(transportadoraId);
    setNovoMot(false);
    setMNome("");
    setMZap("");
    onChange({ transportadoraId, motoristaId: (data as { id: string }).id });
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2" aria-label="Transportadora">
        {transportadoras === null ? (
          <p className="text-apagado">Carregando transportadoras…</p>
        ) : (
          <>
            {transportadoras.length > 0 && !novaTransp && (
              <label className="rotulo">
                Transportadora
                <select
                  className="campo"
                  value={transportadoraId ?? ""}
                  onChange={(e) => onChange({ transportadoraId: e.target.value || null, motoristaId: null })}
                >
                  <option value="">Escolha a transportadora…</option>
                  {transportadoras.map((t) => (
                    <option key={t.id} value={t.id} disabled={t.bloqueada}>
                      {t.nome}
                      {t.bloqueada ? " (bloqueada por faltas)" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {!novaTransp ? (
              <button
                type="button"
                onClick={() => {
                  setErro(null);
                  setNovaTransp(true);
                }}
                className="self-start text-sm font-semibold text-marca underline-offset-2 hover:underline"
              >
                + Cadastrar outra transportadora
              </button>
            ) : (
              <fieldset className="flex flex-col gap-3 rounded-xl border border-orange-200 bg-marca-claro p-4">
                <legend className="px-1 text-sm font-semibold">
                  {transportadoras.length === 0 ? "Cadastre sua primeira transportadora" : "Cadastrar transportadora"}
                </legend>
                <label className="rotulo">
                  Nome
                  <input className="campo" value={tNome} onChange={(e) => setTNome(e.target.value)} />
                </label>
                <label className="rotulo">
                  CNPJ
                  <input
                    className="campo font-mono"
                    inputMode="numeric"
                    placeholder="00.000.000/0000-00"
                    value={tCnpj}
                    onChange={(e) => setTCnpj(e.target.value)}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={cadastrarTransportadora} disabled={salvando} className="btn-escuro">
                    {salvando ? "Salvando…" : "Cadastrar transportadora"}
                  </button>
                  {transportadoras.length > 0 && (
                    <button type="button" onClick={() => setNovaTransp(false)} className="btn-claro">
                      Escolher da lista
                    </button>
                  )}
                </div>
              </fieldset>
            )}
          </>
        )}
      </section>

      {transpEscolhida && !novaTransp && (
        <section className="flex flex-col gap-2" aria-label="Motorista">
          {motoristas === null ? (
            <p className="text-apagado">Carregando motoristas…</p>
          ) : (
            <>
              {motoristas.length > 0 && !novoMot && (
                <label className="rotulo">
                  Motorista
                  <select
                    className="campo"
                    value={motoristaId ?? ""}
                    onChange={(e) => onChange({ transportadoraId, motoristaId: e.target.value || null })}
                  >
                    <option value="">Escolha o motorista…</option>
                    {motoristas.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome} · {formatarZap(m.whatsapp)}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {!novoMot ? (
                <button
                  type="button"
                  onClick={() => {
                    setErro(null);
                    setNovoMot(true);
                  }}
                  className="self-start text-sm font-semibold text-marca underline-offset-2 hover:underline"
                >
                  + Cadastrar outro motorista
                </button>
              ) : (
                <fieldset className="flex flex-col gap-3 rounded-xl border border-orange-200 bg-marca-claro p-4">
                  <legend className="px-1 text-sm font-semibold">Cadastrar motorista da {transpEscolhida.nome}</legend>
                  <label className="rotulo">
                    Nome do motorista
                    <input className="campo" value={mNome} onChange={(e) => setMNome(e.target.value)} />
                  </label>
                  <label className="rotulo">
                    WhatsApp do motorista
                    <input
                      className="campo font-mono"
                      type="tel"
                      inputMode="tel"
                      placeholder="(11) 98765-4321"
                      value={mZap}
                      onChange={(e) => setMZap(e.target.value)}
                    />
                    <span className="text-xs font-normal text-apagado">A confirmação do agendamento chega neste número.</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={cadastrarMotorista} disabled={salvando} className="btn-escuro">
                      {salvando ? "Salvando…" : "Cadastrar motorista"}
                    </button>
                    {motoristas.length > 0 && (
                      <button type="button" onClick={() => setNovoMot(false)} className="btn-claro">
                        Escolher da lista
                      </button>
                    )}
                  </div>
                </fieldset>
              )}
            </>
          )}
        </section>
      )}

      <Link href={`/agendar/${slug}/transportadoras`} className="self-start text-sm text-apagado underline underline-offset-2">
        Editar transportadoras e motoristas
      </Link>

      {erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {erro}
        </p>
      )}
    </div>
  );
}
