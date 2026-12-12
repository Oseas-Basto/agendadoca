"use client";

import { useEffect, useRef, useState } from "react";
import { CampoFoto } from "@/components/CampoFoto";
import { buscarMotoristaPortaria } from "@/app/painel/actions";
import { soDigitos } from "@/lib/motoristas";
import { FUSO } from "@/lib/datas";

type FotoExistente = { caminho: string; url: string } | null;

type Props = {
  empresaId: string;
  fotoObrigatoria: boolean;
  /** Nome que o fornecedor informou no agendamento (pode ser corrigido) */
  nomeInicial: string | null;
  /** Foto já tirada neste agendamento (ex.: no registro da chegada antecipada) */
  fotoInicial?: FotoExistente;
};

function dataCurta(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit", year: "numeric" }).format(
    new Date(iso),
  );
}

/**
 * Dados do motorista no check-in e na chegada antecipada.
 * Digitando o documento (RG ou CPF), carrega nome e foto do cadastro da
 * portaria; motorista novo fica cadastrado ao concluir, com nome e foto.
 * O documento é opcional: sem ele, funciona como antes.
 */
export function DadosMotorista({ empresaId, fotoObrigatoria, nomeInicial, fotoInicial = null }: Props) {
  const [documento, setDocumento] = useState("");
  const [nome, setNome] = useState(nomeInicial ?? "");
  const [cadastrado, setCadastrado] = useState<{ ultimaUtilizacao: string } | null>(null);
  const [fotoExistente, setFotoExistente] = useState<FotoExistente>(fotoInicial);
  const [buscando, setBuscando] = useState(false);
  const [naoEncontrado, setNaoEncontrado] = useState(false);
  // Nome veio do cadastro (pode trocar ao buscar outro documento) ou foi
  // digitado/corrigido pelo operador (não sobrescrever)
  const nomeDoCadastro = useRef(false);
  const ultimoBuscado = useRef("");

  useEffect(() => {
    const digitos = soDigitos(documento);
    if (digitos.length < 5) {
      if (ultimoBuscado.current) {
        ultimoBuscado.current = "";
        setCadastrado(null);
        setNaoEncontrado(false);
        setFotoExistente(fotoInicial);
        if (nomeDoCadastro.current) {
          nomeDoCadastro.current = false;
          setNome(nomeInicial ?? "");
        }
      }
      return;
    }
    if (digitos === ultimoBuscado.current) return;
    const timer = setTimeout(async () => {
      ultimoBuscado.current = digitos;
      setBuscando(true);
      try {
        const achado = await buscarMotoristaPortaria(digitos);
        // O operador já digitou outro documento enquanto buscava
        if (ultimoBuscado.current !== digitos) return;
        if (achado) {
          setCadastrado({ ultimaUtilizacao: achado.ultimaUtilizacao });
          setNaoEncontrado(false);
          if (!nomeDoCadastro.current && nome && nome !== (nomeInicial ?? "")) {
            // Nome corrigido à mão: mantém o que o operador digitou
          } else {
            nomeDoCadastro.current = true;
            setNome(achado.nome);
          }
          setFotoExistente(achado.foto && achado.fotoUrl ? { caminho: achado.foto, url: achado.fotoUrl } : fotoInicial);
        } else {
          setCadastrado(null);
          setNaoEncontrado(true);
          setFotoExistente(fotoInicial);
          if (nomeDoCadastro.current) {
            nomeDoCadastro.current = false;
            setNome(nomeInicial ?? "");
          }
        }
      } catch {
        // Busca é só uma ajuda: sem ela, o operador preenche como antes
        if (ultimoBuscado.current === digitos) ultimoBuscado.current = "";
      } finally {
        setBuscando(false);
      }
    }, 600);
    return () => clearTimeout(timer);
    // nome/nomeInicial/fotoInicial são lidos no momento da busca, sem redisparar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documento]);

  return (
    <div className="flex flex-col gap-2">
      <label className="rotulo text-sm">
        Documento do motorista (RG ou CPF)
        <input
          name="motorista_documento"
          value={documento}
          onChange={(e) => setDocumento(e.target.value)}
          maxLength={20}
          autoComplete="off"
          inputMode="numeric"
          placeholder="Digite para carregar o cadastro"
          className="campo font-mono"
        />
      </label>
      {buscando && <p className="text-sm text-apagado">Procurando cadastro…</p>}
      {!buscando && cadastrado && (
        <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm font-semibold text-green-900">
          ✓ Motorista já cadastrado · última apresentação em {dataCurta(cadastrado.ultimaUtilizacao)}. Confira nome e foto.
        </p>
      )}
      {!buscando && naoEncontrado && (
        <p className="text-sm text-apagado">
          Motorista novo: nome e foto ficam salvos para as próximas entregas.
        </p>
      )}
      <label className="rotulo text-sm">
        Motorista *
        <input
          name="motorista_nome"
          value={nome}
          onChange={(e) => {
            nomeDoCadastro.current = false;
            setNome(e.target.value);
          }}
          required
          maxLength={120}
          autoComplete="off"
          className="campo"
        />
      </label>
      <CampoFoto
        name="foto"
        empresaId={empresaId}
        rotulo="Foto do motorista"
        obrigatoria={fotoObrigatoria}
        existente={fotoExistente}
      />
    </div>
  );
}
