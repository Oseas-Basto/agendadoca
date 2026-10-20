"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Logo } from "@/components/Logo";
import { createClient } from "@/lib/supabase/client";
import { traduzirErroAuth } from "@/lib/erros-auth";

/** Destino do link "Esqueci minha senha": a sessão já veio do /auth/callback. */
export default function NovaSenha() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [temSessao, setTemSessao] = useState<boolean | null>(null);
  const [emailConta, setEmailConta] = useState<string | null>(null);
  const [senha, setSenha] = useState("");
  const [confirma, setConfirma] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    // Link inválido (expirado, já usado ou aberto em outro navegador): não oferece trocar a senha
    // de quem por acaso estiver logado neste navegador.
    if (new URLSearchParams(window.location.search).has("erro")) {
      setTemSessao(false);
      return;
    }
    supabase.auth.getUser().then(({ data }) => {
      setTemSessao(!!data.user);
      setEmailConta(data.user?.email ?? null);
    });
  }, [supabase]);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (senha.length < 6) return setErro("A senha precisa ter pelo menos 6 caracteres.");
    if (senha !== confirma) return setErro("As duas senhas não são iguais.");
    setEnviando(true);
    const { error } = await supabase.auth.updateUser({ password: senha });
    if (error) {
      setEnviando(false);
      return setErro(traduzirErroAuth(error.message));
    }
    // Leva cada um para o lugar certo: equipe ao painel, fornecedor ao portal
    const { data: portal } = await supabase.rpc("meu_portal");
    router.replace(portal ? `/agendar/${portal as string}` : "/painel");
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="flex w-full max-w-sm flex-col gap-5">
        <div className="flex items-center gap-3">
          <Logo />
          <span className="text-lg font-bold">AgendaDoca</span>
        </div>
        {temSessao === false ? (
          <div className="cartao flex flex-col gap-3 p-6">
            <h1 className="text-2xl font-bold">Link expirado</h1>
            <p className="text-[#3E4C55]">
              O link de nova senha expirou, já foi usado ou foi aberto em outro navegador. Peça outro e abra o link no mesmo
              aparelho em que pediu.
            </p>
            <Link href="/recuperar-senha" className="btn-marca self-start">
              Pedir novo link
            </Link>
          </div>
        ) : (
          <form onSubmit={salvar} className="cartao flex flex-col gap-5 p-6" noValidate>
            <div className="flex flex-col gap-1">
              <h1 className="text-2xl font-bold">Criar nova senha</h1>
              {emailConta && (
                <p className="text-sm text-apagado">
                  Para a conta <b className="text-ink">{emailConta}</b>
                </p>
              )}
            </div>
            <label className="rotulo">
              Nova senha
              <input
                type="password"
                autoComplete="new-password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                className="campo"
              />
              <span className="text-xs font-normal text-apagado">Pelo menos 6 caracteres.</span>
            </label>
            <label className="rotulo">
              Repita a nova senha
              <input
                type="password"
                autoComplete="new-password"
                value={confirma}
                onChange={(e) => setConfirma(e.target.value)}
                className="campo"
              />
            </label>
            {erro && (
              <p role="alert" className="text-sm font-semibold text-red-800">
                {erro}
              </p>
            )}
            <button type="submit" disabled={enviando || temSessao === null} className="btn-marca min-h-12 text-base">
              {enviando ? "Salvando…" : "Salvar nova senha"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
