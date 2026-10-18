import { notFound } from "next/navigation";
import { garantirFornecedor, obterUnidade } from "./conta";
import { FormularioAgendamento } from "./FormularioAgendamento";

type Props = { params: Promise<{ slug: string }> };

export default async function Agendar({ params }: Props) {
  const { slug } = await params;
  const unidade = await obterUnidade(slug);
  if (!unidade) notFound();
  const conta = await garantirFornecedor(slug);

  return <FormularioAgendamento slug={slug} unidade={unidade} empresaId={conta.empresa_id} fornecedorId={conta.fornecedor_id} />;
}
