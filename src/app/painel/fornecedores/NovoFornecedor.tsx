"use client";

import { useRef, useState } from "react";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { cnpjValido } from "@/lib/cnpj";
import { consultarCnpj, criarFornecedor, type DadosCnpj } from "./actions";

type Campos = {
  nome: string;
  razao_social: string;
  email_acesso: string;
  contato_nome: string;
  contato_email: string;
  telefone: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
};

const VAZIO: Campos = {
  nome: "",
  razao_social: "",
  email_acesso: "",
  contato_nome: "",
  contato_email: "",
  telefone: "",
  logradouro: "",
  numero: "",
  complemento: "",
  bairro: "",
  cidade: "",
  uf: "",
  cep: "",
};

/**
 * Cadastro de fornecedor com busca automática pelo CNPJ: ao completar um
 * CNPJ válido, consulta a Receita (via servidor) e preenche nome, razão
 * social, endereço, CEP e telefone — só nos campos ainda vazios, para
 * nunca apagar o que a pessoa já digitou. Tudo continua editável, e se a
 * consulta falhar o cadastro segue na mão, sem travar.
 */
export function NovoFornecedor({ children }: { children?: React.ReactNode }) {
  const [cnpj, setCnpj] = useState("");
  const [campos, setCampos] = useState<Campos>(VAZIO);
  const [estado, setEstado] = useState<"parado" | "buscando" | "ok" | "falhou">("parado");
  const [situacao, setSituacao] = useState<string | null>(null);
  const ultimoBuscado = useRef("");

  const mudar = (campo: keyof Campos) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setCampos((c) => ({ ...c, [campo]: e.target.value }));

  async function aoMudarCnpj(valor: string) {
    setCnpj(valor);
    const digitos = valor.replace(/\D/g, "");
    if (digitos.length < 14) {
      setEstado("parado");
      setSituacao(null);
      return;
    }
    if (!cnpjValido(digitos) || ultimoBuscado.current === digitos) return;
    ultimoBuscado.current = digitos;
    setEstado("buscando");
    setSituacao(null);
    let dados: DadosCnpj | null = null;
    try {
      dados = await consultarCnpj(digitos);
    } catch {
      dados = null;
    }
    if (!dados) {
      setEstado("falhou");
      return;
    }
    setCampos((c) => ({
      nome: c.nome || dados.nome,
      razao_social: c.razao_social || dados.razaoSocial,
      email_acesso: c.email_acesso,
      contato_nome: c.contato_nome,
      contato_email: c.contato_email || dados.email,
      telefone: c.telefone || dados.telefone,
      logradouro: c.logradouro || dados.logradouro,
      numero: c.numero || dados.numero,
      complemento: c.complemento || dados.complemento,
      bairro: c.bairro || dados.bairro,
      cidade: c.cidade || dados.cidade,
      uf: c.uf || dados.uf,
      cep: c.cep || dados.cep,
    }));
    setSituacao(dados.situacao);
    setEstado("ok");
  }

  const situacaoRuim = situacao !== null && !/ativa/i.test(situacao);

  return (
    <form action={criarFornecedor} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6">
      <label className="rotulo xl:col-span-2">
        CNPJ (preenche o resto sozinho)
        <input
          name="cnpj"
          required
          inputMode="numeric"
          placeholder="00.000.000/0000-00"
          className="campo font-mono"
          value={cnpj}
          onChange={(e) => void aoMudarCnpj(e.target.value)}
        />
      </label>
      <label className={`rotulo ${children ? "xl:col-span-2" : "xl:col-span-4"}`}>
        Nome do fornecedor
        <input
          name="nome"
          required
          maxLength={120}
          placeholder="Nome fantasia ou razão social"
          className="campo"
          value={campos.nome}
          onChange={mudar("nome")}
        />
      </label>
      {children}
      <label className="rotulo sm:col-span-2 xl:col-span-4">
        Razão social
        <input
          name="razao_social"
          maxLength={160}
          placeholder="Razão social na Receita"
          className="campo"
          value={campos.razao_social}
          onChange={mudar("razao_social")}
        />
      </label>
      <label className="rotulo xl:col-span-2">
        Telefone
        <input
          name="telefone"
          type="tel"
          maxLength={30}
          placeholder="(00) 0000-0000"
          className="campo"
          value={campos.telefone}
          onChange={mudar("telefone")}
        />
      </label>

      {estado === "buscando" && (
        <p role="status" className="text-sm text-apagado sm:col-span-2 xl:col-span-6">
          Buscando os dados desse CNPJ na Receita…
        </p>
      )}
      {estado === "ok" && (
        <p
          role="status"
          className={`rounded-lg px-3 py-2 text-sm sm:col-span-2 xl:col-span-6 ${
            situacaoRuim ? "bg-amber-100 font-semibold text-amber-950" : "bg-green-50 text-green-900"
          }`}
        >
          {situacaoRuim
            ? `⚠️ Atenção: na Receita, essa empresa está ${situacao?.toLowerCase()}. Confira antes de cadastrar — os campos foram preenchidos e você pode ajustar.`
            : "Dados preenchidos pela Receita (empresa ativa). Confira e ajuste o que precisar."}
        </p>
      )}
      {estado === "falhou" && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950 sm:col-span-2 xl:col-span-6">
          Não consegui buscar esse CNPJ agora. Pode preencher na mão que o cadastro funciona igual.
        </p>
      )}

      <label className="rotulo sm:col-span-2 xl:col-span-3">
        Endereço (rua/avenida)
        <input
          name="logradouro"
          maxLength={160}
          placeholder="Rua, avenida…"
          className="campo"
          value={campos.logradouro}
          onChange={mudar("logradouro")}
        />
      </label>
      <label className="rotulo xl:col-span-1">
        Número
        <input name="numero" maxLength={20} className="campo" value={campos.numero} onChange={mudar("numero")} />
      </label>
      <label className="rotulo xl:col-span-2">
        Complemento
        <input
          name="complemento"
          maxLength={80}
          className="campo"
          value={campos.complemento}
          onChange={mudar("complemento")}
        />
      </label>
      <label className="rotulo xl:col-span-2">
        Bairro
        <input name="bairro" maxLength={80} className="campo" value={campos.bairro} onChange={mudar("bairro")} />
      </label>
      <label className="rotulo xl:col-span-1">
        CEP
        <input
          name="cep"
          inputMode="numeric"
          maxLength={10}
          placeholder="00000-000"
          className="campo font-mono"
          value={campos.cep}
          onChange={mudar("cep")}
        />
      </label>
      <label className="rotulo xl:col-span-2">
        Cidade
        <input name="cidade" maxLength={80} className="campo" value={campos.cidade} onChange={mudar("cidade")} />
      </label>
      <label className="rotulo xl:col-span-1">
        UF
        <input
          name="uf"
          maxLength={2}
          placeholder="SP"
          className="campo uppercase"
          value={campos.uf}
          onChange={mudar("uf")}
        />
      </label>
      <label className="rotulo xl:col-span-2">
        E-mail de acesso (recebe o código do link permanente)
        <input
          name="email_acesso"
          type="email"
          maxLength={200}
          placeholder="contato@fornecedor.com.br"
          className="campo"
          value={campos.email_acesso}
          onChange={mudar("email_acesso")}
        />
      </label>
      <label className="rotulo xl:col-span-2">
        Nome do contato
        <input
          name="contato_nome"
          maxLength={120}
          placeholder="Pessoa de referência"
          className="campo"
          value={campos.contato_nome}
          onChange={mudar("contato_nome")}
        />
      </label>
      <label className="rotulo sm:col-span-2 xl:col-span-2">
        E-mail do contato
        <input
          name="contato_email"
          type="email"
          maxLength={200}
          placeholder="contato@fornecedor.com.br"
          className="campo"
          value={campos.contato_email}
          onChange={mudar("contato_email")}
        />
      </label>
      <div className="flex items-end sm:col-span-2 xl:col-span-6">
        <BotaoEnviar classe="btn-escuro" pendente="Cadastrando…">
          + Cadastrar fornecedor
        </BotaoEnviar>
      </div>
    </form>
  );
}
