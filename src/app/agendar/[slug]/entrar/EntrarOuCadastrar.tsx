"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { traduzirErroAuth } from "@/lib/erros-auth";

type Props = { slug: string; unidadeNome: string; completar: boolean; emailLogado: string | null };

/**
 * Entrada do fornecedor no link de agendamento.
 * Não existe mais autocadastro: a conta do fornecedor é criada por convite do administrador.
 */
export function EntrarOuCadastrar({ slug, unidadeNome, completar, emailLogado }: Props) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password: senha });
    setEnviando(false);
    if (error) return setErro(traduzirErroAuth(error.message));
    router.replace(`/agendar/${slug}`);
    router.refresh();
  }

  async function sair() {
    await supabase.auth.signOut();
    router.refresh();
  }

  if (completar) {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-4 py-10">
        <h1 className="text-2xl font-bold">Sua conta não tem acesso a {unidadeNome}</h1>
        <p className="text-[#3A3F45]">
          Você entrou como <b>{emailLogado}</b>, mas esse e-mail não está ligado a um fornecedor deste armazém. O acesso é
          liberado pelo administrador do armazém: peça a ele um convite para o seu e-mail.
        </p>
        <button type="button" onClick={sair} className="btn-claro self-start">
          Sair e entrar com outro e-mail
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Agende sua entrega em {unidadeNome}</h1>
        <p className="text-[#3A3F45]">
          Entre com a conta do seu fornecedor. Ainda não tem acesso? Peça ao administrador do armazém um convite para o seu
          e-mail.
        </p>
      </div>

      <form onSubmit={entrar} className="cartao flex flex-col gap-4 p-5">
        <label className="rotulo">
          E-mail
          <input type="email" required autoComplete="email" className="campo" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="rotulo">
          Senha
          <input
            type="password"
            required
            autoComplete="current-password"
            className="campo"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
          />
        </label>
        {erro && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
            {erro}
          </p>
        )}
        <button type="submit" disabled={enviando} className="btn-marca min-h-12 text-base">
          {enviando ? "Entrando…" : "Entrar"}
        </button>
        <Link href="/recuperar-senha" className="self-start text-sm text-apagado underline underline-offset-2">
          Esqueci minha senha
        </Link>
      </form>
    </main>
  );
}
