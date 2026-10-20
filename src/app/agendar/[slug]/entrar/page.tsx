import Link from "next/link";
import { redirect } from "next/navigation";
import { sairDoPortal } from "../actions";
import { obterConta, obterUnidade } from "../conta";
import { EntrarOuCadastrar } from "./EntrarOuCadastrar";

type Props = { params: Promise<{ slug: string }> };

export default async function Entrar({ params }: Props) {
  const { slug } = await params;
  const unidade = await obterUnidade(slug);
  const { conta, user } = await obterConta(slug);

  if (conta.tipo === "fornecedor") redirect(`/agendar/${slug}`);

  if (conta.tipo === "equipe" || conta.tipo === "outro_armazem") {
    return (
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-4 py-10">
        <h1 className="text-2xl font-bold">
          {conta.tipo === "equipe" ? "Você entrou com a conta do armazém" : "Sua conta é de outro armazém"}
        </h1>
        <p className="text-[#3E4C55]">
          {conta.tipo === "equipe"
            ? "Este link é para fornecedores. Para gerenciar os agendamentos, use o painel."
            : "Este link é de outro armazém. Saia e crie uma conta para ele, ou volte para o seu portal."}
        </p>
        <div className="flex flex-wrap gap-2">
          {conta.tipo === "equipe" ? (
            <Link href="/painel" className="btn-marca">
              Ir para o painel
            </Link>
          ) : (
            conta.slug_proprio && (
              <Link href={`/agendar/${conta.slug_proprio}`} className="btn-marca">
                Ir para o meu portal
              </Link>
            )
          )}
          <form action={sairDoPortal}>
            <input type="hidden" name="slug" value={slug} />
            <button className="btn-claro">Sair desta conta</button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <EntrarOuCadastrar
      slug={slug}
      unidadeNome={unidade?.nome ?? ""}
      completar={conta.tipo === "sem_cadastro"}
      emailLogado={user?.email ?? null}
    />
  );
}
