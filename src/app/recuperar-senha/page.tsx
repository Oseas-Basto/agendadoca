"use client";

import Link from "next/link";
import { useState } from "react";
import { Logo } from "@/components/Logo";
import { createClient } from "@/lib/supabase/client";
import { traduzirErroAuth } from "@/lib/erros-auth";

/** Pede o link de nova senha (serve para equipe do armazém e fornecedores). */
export default function RecuperarSenha() {
  const [email, setEmail] = useState("");
  const [enviado, setEnviado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    const limpo = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(limpo)) return setErro("Informe um e-mail válido.");
    setEnviando(true);
    const { error } = await createClient().auth.resetPasswordForEmail(limpo, {
      redirectTo: `${window.location.origin}/auth/callback?next=/nova-senha`,
    });
    setEnviando(false);
    // Por segurança, a mesma resposta para e-mail com ou sem conta (só erros de limite aparecem)
    if (error && /rate|too many|security/i.test(error.message)) return setErro(traduzirErroAuth(error.message));
    setEnviado(true);
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="flex w-full max-w-sm flex-col gap-5">
        <div className="flex items-center gap-3">
          <Logo />
          <span className="text-lg font-bold">AgendaDoca</span>
        </div>
        {enviado ? (
          <div className="cartao flex flex-col gap-3 p-6" role="status">
            <h1 className="text-2xl font-bold">Confira seu e-mail</h1>
            <p className="text-[#3A3F45]">
              Se existir uma conta com <b>{email.trim()}</b>, enviamos um link para criar uma nova senha. Ele vale por pouco
              tempo; confira também a caixa de spam.
            </p>
          </div>
        ) : (
          <form onSubmit={enviar} className="cartao flex flex-col gap-5 p-6" noValidate>
            <div className="flex flex-col gap-1">
              <h1 className="text-2xl font-bold">Esqueci minha senha</h1>
              <p className="text-sm text-apagado">Informe o e-mail da sua conta e enviamos um link para criar outra senha.</p>
            </div>
            <label className="rotulo">
              E-mail
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="campo"
              />
            </label>
            {erro && (
              <p role="alert" className="text-sm font-semibold text-red-800">
                {erro}
              </p>
            )}
            <button type="submit" disabled={enviando} className="btn-marca min-h-12 text-base">
              {enviando ? "Enviando…" : "Enviar link"}
            </button>
          </form>
        )}
        <Link href="/login" className="text-center text-sm text-apagado underline underline-offset-2">
          Voltar para o login
        </Link>
      </div>
    </main>
  );
}
