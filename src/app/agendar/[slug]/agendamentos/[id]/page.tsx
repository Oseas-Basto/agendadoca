import Link from "next/link";
import { notFound } from "next/navigation";
import { QRCode } from "@/components/QRCode";
import { diaCurto, diaDoISO, hora } from "@/lib/datas";
import { SELECT_NOTAS, type NotaFiscal, type Status } from "@/lib/tipos";
import { garantirFornecedor, obterConta, obterUnidade } from "../../conta";
import { CompletarAgendamento } from "./CompletarAgendamento";
import { RemarcarCancelar } from "./RemarcarCancelar";

type Props = { params: Promise<{ slug: string; id: string }> };

export const metadata = { title: "Completar agendamento · AgendaDoca" };

type Item = {
  id: string;
  codigo: string;
  status: Status;
  inicio: string;
  fim: string;
  operacao: "descarga" | "carga";
  qtd_paletes: number | null;
  transportadora_id: string | null;
  motorista_id: string | null;
  placa: string | null;
  tipos_carga: { nome: string } | null;
  notas_fiscais: NotaFiscal[];
};

export default async function Completar({ params }: Props) {
  const { slug, id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const conta = await garantirFornecedor(slug);
  const { supabase } = await obterConta(slug);

  // A segurança por linha só devolve agendamentos deste fornecedor
  const { data } = await supabase
    .from("agendamentos")
    .select(
      "id, codigo, status, inicio, fim, operacao, qtd_paletes, transportadora_id, motorista_id, placa, tipos_carga(nome), " +
        SELECT_NOTAS,
    )
    .eq("id", id)
    .maybeSingle();
  const a = data as unknown as Item | null;
  if (!a) notFound();

  const editavel = a.status === "solicitado" || a.status === "confirmado";
  const unidade = await obterUnidade(slug);
  const antesDoHorario = new Date(a.inicio).getTime() > Date.now();

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 px-4 py-6">
      <Link href={`/agendar/${slug}/agendamentos`} className="self-start text-sm text-apagado underline underline-offset-2">
        ← Meus agendamentos
      </Link>
      <div className="flex flex-col gap-1">
        <span className="font-mono text-sm text-apagado">{a.codigo}</span>
        <h1 className="text-2xl font-bold">
          {diaCurto(diaDoISO(a.inicio))} · {hora(a.inicio)}–{hora(a.fim)}
        </h1>
        <span className="text-sm text-[#3E4C55]">
          {a.operacao === "descarga" ? "Entrega" : "Retirada"}
          {a.tipos_carga?.nome ? ` · ${a.tipos_carga.nome}` : ""}
          {a.qtd_paletes != null ? ` · ${a.qtd_paletes} paletes` : ""}
        </span>
      </div>

      {editavel && (
        <section aria-label="Comprovante para a portaria" className="cartao flex flex-col items-center gap-2 p-5 text-center">
          <span className="text-sm text-apagado">Comprovante para a portaria</span>
          <QRCode texto={a.codigo} tamanho={180} titulo={`QR code do agendamento ${a.codigo}`} />
          <span className="font-mono text-2xl font-semibold tracking-wide">{a.codigo}</span>
          {a.status === "solicitado" && (
            <span className="text-sm font-semibold text-amber-800">Aguardando aprovação do armazém</span>
          )}
          {unidade?.aviso_chegada && (
            <p className="mt-1 rounded-lg bg-amber-100 px-4 py-2 text-sm font-semibold text-amber-950">{unidade.aviso_chegada}</p>
          )}
          <span className="text-xs text-apagado">O motorista mostra este QR code (ou o código) na portaria.</span>
        </section>
      )}

      {editavel && antesDoHorario && (
        <RemarcarCancelar
          slug={slug}
          agendamentoId={a.id}
          inicio={a.inicio}
          qtdPaletes={a.qtd_paletes}
          aprovacaoAutomatica={!!unidade?.aprovacao_automatica}
        />
      )}

      {editavel ? (
        <CompletarAgendamento
          slug={slug}
          agendamentoId={a.id}
          empresaId={conta.empresa_id}
          fornecedorId={conta.fornecedor_id}
          inicial={{ transportadoraId: a.transportadora_id, motoristaId: a.motorista_id, placa: a.placa ?? "" }}
          notas={a.notas_fiscais}
        />
      ) : (
        <p className="cartao p-5 text-apagado">
          Este agendamento não pode mais ser alterado.
        </p>
      )}
    </main>
  );
}
