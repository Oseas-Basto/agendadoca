import Link from "next/link";
import { notFound } from "next/navigation";
import { BotaoImprimir } from "@/components/BotaoImprimir";
import { hora, diaLongo, diaDoISO } from "@/lib/datas";
import { exigirPapel, type Papel } from "@/lib/papel";
import { ETAPAS, ITENS_PADRAO_CONFERENCIA, type EtapaId, type ItemConferencia } from "@/lib/recebimento";
import { createClient } from "@/lib/supabase/server";
import { nomeTransportadora, SELECT_AGENDAMENTO, type Agendamento } from "@/lib/tipos";

export const metadata = { title: "Protocolo de recebimento · AgendaDoca" };

const PAPEIS_VER: Papel[] = ["admin", "operador", "fiscal", "assistente", "planejador"];

export default async function Protocolo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await exigirPapel(PAPEIS_VER);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: ag } = await supabase.from("agendamentos").select(`${SELECT_AGENDAMENTO}, unidade_id, operacao`).eq("id", id).maybeSingle();
  if (!ag) notFound();
  const a = ag as unknown as Agendamento & { unidade_id: string; operacao: string };
  if (a.operacao !== "descarga") notFound();

  const [{ data: unidade }, { data: conf }, { data: etapasData }] = await Promise.all([
    supabase.from("unidades").select("nome, itens_conferencia").eq("id", a.unidade_id).maybeSingle(),
    supabase
      .from("conferencias_docs")
      .select("resultado, itens, observacao, por_nome, em")
      .eq("agendamento_id", id)
      .order("em", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("etapas_recebimento").select("etapa, em, responsavel").eq("agendamento_id", id),
  ]);
  const feitas = new Map(((etapasData ?? []) as { etapa: EtapaId; em: string; responsavel: string }[]).map((e) => [e.etapa, e]));
  const itensConf = (conf?.itens as ItemConferencia[] | undefined) ?? ((unidade?.itens_conferencia as string[] | null) ?? ITENS_PADRAO_CONFERENCIA).map((item) => ({ item, ok: null as never }));
  const notas = (a.notas_fiscais ?? []).map((n) => n.numero).filter(Boolean).join(", ");
  const transportadora = nomeTransportadora(a as never);
  const caixa = "inline-block size-4 border border-black align-middle";

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-5 p-4 text-black sm:p-8 print:max-w-none print:p-0">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <Link href={`/painel/recebimento/${a.id}`} className="text-sm underline">
          ← Voltar
        </Link>
        <BotaoImprimir />
      </div>

      <header className="flex flex-col gap-1 border-b-2 border-black pb-2">
        <h1 className="text-2xl font-bold">Protocolo de recebimento</h1>
        <p className="text-sm">
          {unidade?.nome ?? ""} · {a.chegou_em ? diaLongo(diaDoISO(a.chegou_em)) : ""} · {a.codigo}
        </p>
      </header>

      <table className="w-full border-collapse text-sm">
        <tbody>
          {[
            ["Placa", a.placa ?? ""],
            ["Motorista", a.motorista_nome ?? ""],
            ["Fornecedor", a.fornecedor ?? ""],
            ["Transportadora", transportadora ?? ""],
            ["Nota(s) fiscal(is)", notas],
            ["Paletes", a.qtd_paletes != null ? String(a.qtd_paletes) : ""],
            ["Doca", a.docas?.nome ?? ""],
          ].map(([r, v]) => (
            <tr key={r} className="border border-black">
              <th className="w-40 border border-black p-1.5 text-left font-semibold">{r}</th>
              <td className="p-1.5">{v || " "}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section>
        <h2 className="mb-1 text-lg font-bold">Conferência de documentos</h2>
        <ul className="flex flex-col gap-1 text-sm">
          {itensConf.map((i, k) => (
            <li key={k} className="flex items-center gap-2">
              <span className={caixa}>{i.ok === true ? <span className="block text-center text-xs leading-4">✔</span> : i.ok === false ? <span className="block text-center text-xs leading-4">✘</span> : null}</span>
              {i.item}
            </li>
          ))}
        </ul>
        <p className="mt-1 text-sm">
          Conferido por: {conf?.por_nome ?? "______________________"} {conf?.em ? `às ${hora(conf.em)}` : "às ____:____"}
          {conf?.observacao ? ` · Obs.: ${conf.observacao}` : ""}
        </p>
      </section>

      <section>
        <h2 className="mb-1 text-lg font-bold">Etapas</h2>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-gray-200 print:bg-gray-200">
              <th className="border border-black p-1.5 text-left">Etapa</th>
              <th className="w-24 border border-black p-1.5 text-left">Hora</th>
              <th className="border border-black p-1.5 text-left">Responsável</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border border-black p-1.5">Encostou na doca</td>
              <td className="border border-black p-1.5">{a.em_doca_em ? hora(a.em_doca_em) : " "}</td>
              <td className="border border-black p-1.5">{" "}</td>
            </tr>
            {ETAPAS.map((e) => {
              const f = feitas.get(e.id);
              return (
                <tr key={e.id}>
                  <td className="border border-black p-1.5">{e.rotulo}</td>
                  <td className="border border-black p-1.5">{f ? hora(f.em) : " "}</td>
                  <td className="border border-black p-1.5">{f?.responsavel ?? " "}</td>
                </tr>
              );
            })}
            <tr>
              <td className="border border-black p-1.5">Liberação da doca</td>
              <td className="border border-black p-1.5">{a.liberado_em ? hora(a.liberado_em) : " "}</td>
              <td className="border border-black p-1.5">{" "}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="mt-6 grid grid-cols-2 gap-8 text-sm">
        <p className="border-t border-black pt-1">Operador (conferente)</p>
        <p className="border-t border-black pt-1">Assistente de recebimento (MIGO)</p>
      </section>
    </main>
  );
}
