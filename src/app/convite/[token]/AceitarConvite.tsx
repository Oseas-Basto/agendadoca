"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { traduzirErroAuth } from "@/lib/erros-auth";

type Props = { token: string; emailConvite: string; emailLogado: string | null; nomeLogado: string };
type Aba = "criar" | "entrar";

/** Cria a conta (ou entra) com o e-mail do convite e entra na equipe. */
export function AceitarConvite({ token, emailConvite, emailLogado, nomeLogado }: Props) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [aba, setAba] = useState<Aba>("criar");
  const [nome, setNome] = useState(nomeLogado);
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const logadoComOutro = emailLogado && emailLogado !== emailConvite;

  async function aceitar(): Promise<boolean> {
    const { error } = await supabase.rpc("aceitar_convite", { p_token: token, p_nome: nome.trim() });
    if (error) {
      setErro(error.message);
      return false;
    }
    router.replace("/painel");
    router.refresh();
    return true;
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (nome.trim().length < 2) return setErro("Informe o seu nome.");
    setEnviando(true);

    if (emailLogado === emailConvite) {
      await aceitar();
      return setEnviando(false);
    }

    if (senha.length < 6) {
      setEnviando(false);
      return setErro("A senha precisa ter pelo menos 6 caracteres.");
    }

    if (aba === "entrar") {
      const { error } = await supabase.auth.signInWithPassword({ email: emailConvite, password: senha });
      if (error) {
        setEnviando(false);
        return setErro(traduzirErroAuth(error.message));
      }
      await aceitar();
      return setEnviando(false);
    }

    const { data, error } = await supabase.auth.signUp({
      email: emailConvite,
      password: senha,
      options: {
        data: { convite: { token, nome: nome.trim() }, nome: nome.trim() },
        emailRedirectTo: `${window.location.origin}/auth/callback?next=/painel`,
      },
    });
    if (error) {
      setEnviando(false);
      return setErro(traduzirErroAuth(error.message));
    }
    if (!data.session) {
      setEnviando(false);
      return setAviso(`Enviamos um link de confirmação para ${emailConvite}. Abra o e-mail e clique no link para entrar na equipe. Se não chegar e você já tem conta com esse e-mail, use "Já tenho conta".`);
    }
    await aceitar();
    setEnviando(false);
  }

  async function sair() {
    await supabase.auth.signOut();
    router.refresh();
  }

  if (aviso) {
    return (
      <div className="cartao flex flex-col gap-2 p-6" role="status">
        <h2 className="text-xl font-bold">Confirme seu e-mail</h2>
        <p className="text-[#3E4C55]">{aviso}</p>
      </div>
    );
  }

  if (logadoComOutro) {
    return (
      <div className="cartao flex flex-col gap-3 p-6">
        <p>
          Este convite é para <b>{emailConvite}</b>, mas você está logado como <b>{emailLogado}</b>.
        </p>
        <button type="button" onClick={sair} className="btn-claro self-start">
          Sair e continuar
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={enviar} className="cartao flex flex-col gap-4 p-6" noValidate>
      {!emailLogado && (
        <div role="group" aria-label="Conta" className="grid grid-cols-2 gap-2">
          {(
            [
              ["criar", "Criar minha conta"],
              ["entrar", "Já tenho conta"],
            ] as const
          ).map(([valor, rotulo]) => (
            <button
              key={valor}
              type="button"
              aria-pressed={aba === valor}
              onClick={() => {
                setErro(null);
                setAba(valor);
              }}
              className={`btn text-sm ${aba === valor ? "bg-marca text-white" : "border border-linha bg-white text-ink"}`}
            >
              {rotulo}
            </button>
          ))}
        </div>
      )}

      <label className="rotulo">
        E-mail
        <input className="campo bg-chao" value={emailConvite} readOnly aria-readonly="true" />
      </label>
      <label className="rotulo">
        Seu nome
        <input className="campo" autoComplete="name" value={nome} onChange={(e) => setNome(e.target.value)} />
      </label>
      {!emailLogado && (
        <label className="rotulo">
          {aba === "criar" ? "Crie uma senha" : "Senha"}
          <input
            className="campo"
            type="password"
            autoComplete={aba === "criar" ? "new-password" : "current-password"}
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
          />
          {aba === "entrar" && (
            <Link href="/recuperar-senha" className="self-start text-xs font-normal text-apagado underline underline-offset-2">
              Esqueci minha senha
            </Link>
          )}
        </label>
      )}

      {erro && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
          {erro}
        </p>
      )}

      <button type="submit" disabled={enviando} className="btn-marca min-h-12 text-base">
        {enviando ? "Entrando…" : "Confirmar acesso"}
      </button>
    </form>
  );
}
