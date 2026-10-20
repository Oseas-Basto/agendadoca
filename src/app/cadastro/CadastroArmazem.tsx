"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { sugerirSlug, traduzirErroAuth } from "@/lib/erros-auth";

export type CadastroArmazemPendente = {
  nome_empresa: string;
  cnpj: string;
  nome: string;
  unidade: string;
  slug: string;
};

/**
 * Cria a conta do armazém. Sem conta: e-mail + senha + dados da empresa.
 * Já logado (sem empresa): só os dados da empresa.
 */
export function CadastroArmazem({ emailLogado }: { emailLogado: string | null }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [empresa, setEmpresa] = useState("");
  const [cnpj, setCnpj] = useState("");
  const [unidade, setUnidade] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEditado, setSlugEditado] = useState(false);
  const [slugLivre, setSlugLivre] = useState<boolean | null>(null);

  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Sugere o endereço do link a partir do nome da unidade/empresa
  useEffect(() => {
    if (!slugEditado) setSlug(sugerirSlug(unidade || empresa));
  }, [empresa, unidade, slugEditado]);

  // Confere se o endereço está livre (com pequena espera enquanto digita)
  useEffect(() => {
    setSlugLivre(null);
    if (!/^[a-z0-9-]{3,60}$/.test(slug)) return;
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc("slug_disponivel", { p_slug: slug });
      setSlugLivre(data === true);
    }, 400);
    return () => clearTimeout(t);
  }, [slug, supabase]);

  function validar(): string | null {
    if (nome.trim().length < 2) return "Informe o seu nome.";
    if (!emailLogado) {
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) return "Informe um e-mail válido.";
      if (senha.length < 6) return "A senha precisa ter pelo menos 6 caracteres.";
    }
    if (empresa.trim().length < 2) return "Informe o nome da empresa.";
    const digitos = cnpj.replace(/\D/g, "");
    if (digitos && digitos.length !== 14) return "CNPJ precisa ter 14 números (ou deixe em branco).";
    if (!/^[a-z0-9-]{3,60}$/.test(slug)) return "O endereço do link usa só letras minúsculas, números e hífen (3 a 60).";
    if (slugLivre === false) return "Esse endereço de link já está em uso. Escolha outro.";
    return null;
  }

  async function criarEmpresa(dados: CadastroArmazemPendente): Promise<boolean> {
    const { error } = await supabase.rpc("criar_minha_empresa", {
      p_nome_empresa: dados.nome_empresa,
      p_cnpj: dados.cnpj || null,
      p_nome: dados.nome,
      p_unidade: dados.unidade,
      p_slug: dados.slug,
    });
    if (error) {
      setErro(error.message);
      return false;
    }
    return true;
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setAviso(null);
    const problema = validar();
    if (problema) return setErro(problema);

    const dados: CadastroArmazemPendente = {
      nome_empresa: empresa.trim(),
      cnpj: cnpj.replace(/\D/g, ""),
      nome: nome.trim(),
      unidade: unidade.trim() || empresa.trim(),
      slug,
    };

    setEnviando(true);
    if (!emailLogado) {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim().toLowerCase(),
        password: senha,
        options: {
          data: { cadastro_armazem: dados, nome: dados.nome },
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/painel`,
        },
      });
      if (error) {
        setEnviando(false);
        return setErro(traduzirErroAuth(error.message));
      }
      if (!data.session) {
        // Confirmação de e-mail ligada: a empresa é criada quando a pessoa voltar pelo link.
        setEnviando(false);
        setAviso(
          `Quase lá! Enviamos um link de confirmação para ${email.trim()}. Abra o e-mail e clique no link: você entra no painel com a empresa criada. Se não chegar e você já tem conta com esse e-mail, entre com sua senha.`,
        );
        return;
      }
    }

    const ok = await criarEmpresa(dados);
    setEnviando(false);
    if (ok) {
      router.replace("/painel/configuracoes?ok=" + encodeURIComponent("Empresa criada! Confira o horário, as docas e os tipos de carga."));
      router.refresh();
    }
  }

  if (aviso) {
    return (
      <div className="cartao flex flex-col gap-3 p-6" role="status">
        <h1 className="text-2xl font-bold">Confirme seu e-mail</h1>
        <p className="text-[#3E4C55]">{aviso}</p>
      </div>
    );
  }

  return (
    <form onSubmit={enviar} className="cartao flex flex-col gap-4 p-6" noValidate>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Criar conta do armazém</h1>
        <p className="text-sm text-apagado">
          {emailLogado
            ? `Você está logado como ${emailLogado}. Falta só cadastrar a empresa.`
            : "Grátis para começar. Em 2 minutos você tem o link para os fornecedores agendarem."}
        </p>
      </div>

      <label className="rotulo">
        Seu nome
        <input className="campo" autoComplete="name" value={nome} onChange={(e) => setNome(e.target.value)} />
      </label>
      {!emailLogado && (
        <>
          <label className="rotulo">
            E-mail
            <input
              className="campo"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="rotulo">
            Senha
            <input
              className="campo"
              type="password"
              autoComplete="new-password"
              minLength={6}
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
            />
            <span className="text-xs font-normal text-apagado">Pelo menos 6 caracteres.</span>
          </label>
        </>
      )}

      <hr className="border-linha" />

      <label className="rotulo">
        Nome da empresa
        <input className="campo" autoComplete="organization" value={empresa} onChange={(e) => setEmpresa(e.target.value)} />
      </label>
      <label className="rotulo">
        CNPJ (opcional)
        <input
          className="campo font-mono"
          inputMode="numeric"
          placeholder="00.000.000/0000-00"
          value={cnpj}
          onChange={(e) => setCnpj(e.target.value)}
        />
      </label>
      <label className="rotulo">
        Nome da unidade (opcional)
        <input
          className="campo"
          placeholder="Ex.: CD Guarulhos"
          value={unidade}
          onChange={(e) => setUnidade(e.target.value)}
        />
      </label>
      <label className="rotulo">
        Endereço do link de agendamento
        <span className="flex items-center gap-1">
          <span className="font-mono text-sm text-apagado">/agendar/</span>
          <input
            className="campo font-mono"
            value={slug}
            onChange={(e) => {
              setSlugEditado(true);
              setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60));
            }}
          />
        </span>
        <span
          className={`text-xs font-normal ${slugLivre === false ? "font-semibold text-red-800" : "text-apagado"}`}
          aria-live="polite"
        >
          {slugLivre === false
            ? "Esse endereço já está em uso."
            : slugLivre
              ? "Endereço disponível."
              : "É o link que você vai mandar para os fornecedores."}
        </span>
      </label>

      {erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {erro}
        </p>
      )}

      <button type="submit" disabled={enviando} className="btn-marca min-h-12 text-base">
        {enviando ? "Criando…" : "Criar conta"}
      </button>
    </form>
  );
}
