import Link from "next/link";
import { ResumoNotas } from "@/components/ResumoNotas";
import { StatusPill } from "@/components/StatusPill";
import { diaCurto, diaDoISO, hora } from "@/lib/datas";
import { SELECT_NOTAS, type NotaFiscal, type Status } from "@/lib/tipos";
import { garantirFornecedor, obterConta, obterUnidade } from "../conta";

type Props = { params: Promise<{ slug: string }> };

type Item = {
  id: string;
  codigo: string;
  status: Status;
  inicio: string;
  fim: string;
  operacao: "descarga" | "carga";
  placa: string | null;
  motorista_nome: string | null;
  nota_fiscal: string | null;
  motivo_recusa: string | null;
  docas: { nome: string } | null;
  transportadoras: { nome: string } | null;
  tipos_carga: { nome: string } | null;
  notas_fiscais: NotaFiscal[];
};

export const metadata = { title: "Meus agendamentos · AgendaDoca" };

const EDITAVEL: Status[] = ["solicitado", "confirmado"];

function Cartao({ a, slug, aviso }: { a: Item; slug: string; aviso?: string | null }) {
  const editavel = EDITAVEL.includes(a.status);
  const faltam = [
    !a.transportadoras && "transportadora",
    !a.motorista_nome && "motorista",
    !a.placa && "placa",
    a.notas_fiscais.length === 0 && "notas",
  ].filter(Boolean) as string[];
  return (
    <article className="cartao flex flex-col gap-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-sm text-apagado">{a.codigo}</span>
        <StatusPill status={a.status} />
      </div>
      <div className="text-lg font-semibold">
        {diaCurto(diaDoISO(a.inicio))} · {hora(a.inicio)}–{hora(a.fim)}
      </div>
      <div className="text-sm text-[#3E4C55]">
        {a.operacao === "descarga" ? "Entrega" : "Retirada"}
        {a.tipos_carga?.nome ? ` · ${a.tipos_carga.nome}` : ""}
        {a.nota_fiscal ? ` · NF ${a.nota_fiscal}` : ""}
      </div>
      <div className="text-sm text-apagado">
        {a.transportadoras?.nome ?? "—"} · {a.motorista_nome ?? "—"} · <span className="font-mono">{a.placa ?? "—"}</span>
      </div>
      {editavel && faltam.length > 0 && (
        <p className="text-sm font-semibold text-amber-900">Falta informar: {faltam.join(", ")}</p>
      )}
      {editavel && aviso && <p className="text-sm font-semibold text-[#3E4C55]">⏱ {aviso}</p>}
      {a.status === "em_doca" && a.docas?.nome && (
        <p className="rounded-lg bg-ceu px-3 py-2 text-sm text-noite">
          Caminhão chamado: <b>{a.docas.nome}</b>
        </p>
      )}
      <ResumoNotas notas={a.notas_fiscais} compacto />
      {editavel && (
        <Link href={`/agendar/${slug}/agendamentos/${a.id}`} className="btn-claro self-start">
          {faltam.length > 0 ? "Completar dados e anexos" : "Editar motorista e anexos"}
        </Link>
      )}
      {a.status === "recusado" && (
        <p className="rounded-lg bg-chao p-3 text-sm">
          <b>Motivo da recusa:</b> {a.motivo_recusa || "não informado"}
        </p>
      )}
    </article>
  );
}

export default async function MeusAgendamentos({ params }: Props) {
  const { slug } = await params;
  await garantirFornecedor(slug);
  const { supabase } = await obterConta(slug);
  const unidade = await obterUnidade(slug);
  const aviso = unidade?.aviso_chegada ?? null;

  const { data, error } = await supabase
    .from("agendamentos")
    .select(
      "id, codigo, status, inicio, fim, operacao, placa, motorista_nome, nota_fiscal, motivo_recusa, " +
        "docas(nome), transportadoras!agendamentos_transportadora_id_fkey(nome), tipos_carga(nome), " +
        SELECT_NOTAS,
    )
    .order("inicio", { ascending: false })
    .limit(60);

  const todos = (data ?? []) as unknown as Item[];
  const agora = Date.now();
  const proximos = todos
    .filter((a) => new Date(a.fim).getTime() >= agora && !["recusado", "cancelado", "concluido", "no_show"].includes(a.status))
    .reverse();
  const anteriores = todos.filter((a) => !proximos.includes(a));

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold">Meus agendamentos</h1>
        <Link href={`/agendar/${slug}`} className="btn-marca">
          + Novo agendamento
        </Link>
      </div>

      {error && <p className="cartao p-5 text-red-800">Não foi possível carregar os agendamentos.</p>}

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-apagado">Próximos</h2>
        {proximos.length === 0 && <p className="cartao p-5 text-apagado">Nenhum agendamento pela frente.</p>}
        {proximos.map((a) => (
          <Cartao key={a.id} a={a} slug={slug} aviso={aviso} />
        ))}
      </section>

      {anteriores.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-apagado">Anteriores e recusados</h2>
          {anteriores.map((a) => (
            <Cartao key={a.id} a={a} slug={slug} />
          ))}
        </section>
      )}
    </main>
  );
}
