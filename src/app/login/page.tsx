"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Logo } from "@/components/Logo";
import { createClient } from "@/lib/supabase/client";

function traduzirErroLogin(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar: abra o link que enviamos.";
  const dev = process.env.NODE_ENV === "development";
  if (m.includes("invalid api key") || m.includes("no api key"))
    return dev ? "Chave do Supabase inválida. Confira o .env.local e reinicie o npm run dev." : "Serviço indisponível no momento. Tente de novo em instantes.";
  if (m.includes("fetch"))
    return dev ? "Não foi possível falar com o Supabase. Confira a URL no .env.local e a internet." : "Sem conexão. Confira a internet e tente de novo.";
  if (m.includes("rate limit") || m.includes("too many")) return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
  return "Não foi possível entrar. Tente de novo.";
}

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    const { error } = await createClient().auth.signInWithPassword({ email: email.trim().toLowerCase(), password: senha });
    if (error) {
      setErro(traduzirErroLogin(error.message));
      setEnviando(false);
      return;
    }
    router.replace("/painel");
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form onSubmit={entrar} className="cartao flex w-full max-w-sm flex-col gap-5 p-6">
        <div className="flex items-center gap-3">
          <Logo />
          <span className="text-lg font-bold">AgendaDoca</span>
        </div>
        <h1 className="text-2xl font-bold">Entrar no painel</h1>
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
        <label className="rotulo">
          Senha
          <input
            type="password"
            required
            autoComplete="current-password"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="campo"
          />
        </label>
        {erro && (
          <p role="alert" className="text-sm font-semibold text-red-800">
            {erro}
          </p>
        )}
        <button type="submit" disabled={enviando} className="btn-marca min-h-12 text-base">
          {enviando ? "Entrando…" : "Entrar"}
        </button>
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <Link href="/recuperar-senha" className="text-apagado underline underline-offset-2">
            Esqueci minha senha
          </Link>
          <Link href="/cadastro" className="font-semibold text-marca underline-offset-2 hover:underline">
            Criar conta do armazém
          </Link>
        </div>
      </form>
    </main>
  );
}
