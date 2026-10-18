import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { diaCurto, diaDoISO, hora } from "@/lib/datas";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { criarOcorrencia } from "../actions";

type Props = { searchParams: Promise<{ agendamento?: string; erro?: string }> };

export const metadata = { title: "Nova ocorrência · AgendaDoca" };

type Recebido = { id: string; codigo: string; fornecedor: string | null; placa: string | null; chegou_em: string; nota_fiscal: string | null };

export default async function NovaOcorrencia({ searchParams }: Props) {
  const { agendamento, erro } = await searchParams;
  await exigirPapel(["admin", "operador"]);
  const supabase = await createClient();
  const desde = new Date(Date.now() - 15 * 86400000).toISOString();
  const [{ data: recData }, { data: fornData }] = await Promise.all([
    // Recebimentos dos últimos 15 dias (quem já chegou)
    supabase
      .from("agendamentos")
      .select("id, codigo, fornecedor, placa, chegou_em, nota_fiscal")
      .not("chegou_em", "is", null)
      .gte("chegou_em", desde)
      .order("chegou_em", { ascending: false })
      .limit(200),
    supabase.from("fornecedores").select("id, nome").eq("ativo", true).order("nome"),
  ]);
  const recebidos = (recData ?? []) as Recebido[];
  const fornecedores = (fornData ?? []) as { id: string; nome: string }[];
  const escolhido = recebidos.find((r) => r.id === agendamento)?.id ?? "";

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 p-4 sm:p-8">
      <Link href="/painel/ocorrencias" className="self-start text-sm text-apagado underline underline-offset-2">
        ← Ocorrências
      </Link>
      <h1 className="text-3xl font-bold tracking-tight">Nova ocorrência</h1>
      <AvisoErro mensagem={erro} />

      <form action={criarOcorrencia} className="cartao flex flex-col gap-4 p-5">
        <label className="rotulo">
          Recebimento (agendamento)
          <select name="agendamento_id" defaultValue={escolhido} className="campo">
            <option value="">Sem agendamento: escolher o fornecedor abaixo</option>
            {recebidos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.codigo} · {diaCurto(diaDoISO(r.chegou_em))} {hora(r.chegou_em)} · {r.fornecedor ?? "—"}
                {r.placa ? ` · ${r.placa}` : ""}
                {r.nota_fiscal ? ` · NF ${r.nota_fiscal}` : ""}
              </option>
            ))}
          </select>
          <span className="text-xs font-normal text-apagado">
            Com o agendamento, o fornecedor, a nota e os horários entram sozinhos no dossiê.
          </span>
        </label>
        <label className="rotulo">
          Fornecedor (se não houver agendamento)
          <select name="fornecedor_id" defaultValue="" className="campo">
            <option value="">—</option>
            {fornecedores.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="rotulo">
          Nota(s) fiscal(is)
          <input name="nota_fiscal" maxLength={200} placeholder="Ex.: 12345, 12346" className="campo font-mono" />
        </label>
        <label className="rotulo">
          Resumo do que aconteceu
          <textarea name="resumo" maxLength={2000} rows={3} className="campo min-h-24 py-2" placeholder="Ex.: 4 caixas amassadas no palete 2, faltaram 10 unidades do SKU 999." />
        </label>
        <BotaoEnviar classe="btn-marca min-h-12" pendente="Criando…">
          Criar e incluir itens
        </BotaoEnviar>
      </form>
    </main>
  );
}
