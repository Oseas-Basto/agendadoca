import Link from "next/link";
import { notFound } from "next/navigation";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { diaCurto, diaDoISO, hora } from "@/lib/datas";
import {
  formatarQuantidade,
  SELECT_OCORRENCIA,
  SITUACAO_OCORRENCIA,
  TIPOS_OCORRENCIA,
  type FotoOcorrencia,
  type ItemOcorrencia,
  type Ocorrencia,
} from "@/lib/ocorrencias";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { adicionarItem, mudarSituacao, removerFoto, removerItem, salvarDados } from "../actions";
import { EnviarFotos } from "./EnviarFotos";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> };

export const metadata = { title: "Ocorrência · AgendaDoca" };

function quando(iso: string | null) {
  return iso ? `${diaCurto(diaDoISO(iso))} ${hora(iso)}` : "—";
}

export default async function OcorrenciaDetalhe({ params, searchParams }: Props) {
  const { id } = await params;
  const { ok, erro } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const papel = await exigirPapel(["admin", "operador", "planejador"]);
  const supabase = await createClient();

  const { data } = await supabase
    .from("ocorrencias")
    .select(
      `${SELECT_OCORRENCIA}, empresa_id, ocorrencia_itens(id, tipo, produto, quantidade, unidade_medida, descricao, criado_em), ocorrencia_fotos(id, path, legenda, criado_em), agendamentos(codigo, placa, chegou_em)`,
    )
    .eq("id", id)
    .maybeSingle();
  const o = data as unknown as
    | (Ocorrencia & {
        empresa_id: string;
        ocorrencia_itens: (ItemOcorrencia & { criado_em: string })[];
        ocorrencia_fotos: (FotoOcorrencia & { criado_em: string })[];
        agendamentos: { codigo: string; placa: string | null; chegou_em: string | null } | null;
      })
    | null;
  if (!o) notFound();
  // Agendamento antigo sem fornecedor cadastrado: deixa escolher na ocorrência
  const semFornecedor = !o.fornecedor_id;
  const { data: fornData } = semFornecedor
    ? await supabase.from("fornecedores").select("id, nome").eq("ativo", true).order("nome")
    : { data: null };
  const fornecedores = (fornData ?? []) as { id: string; nome: string }[];
  const itens = [...o.ocorrencia_itens].sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  const fotos = [...o.ocorrencia_fotos].sort((a, b) => a.criado_em.localeCompare(b.criado_em));

  const urls = new Map<string, string>();
  if (fotos.length) {
    const { data: assinadas } = await supabase.storage.from("ocorrencias").createSignedUrls(
      fotos.map((f) => f.path),
      3600,
    );
    (assinadas ?? []).forEach((d) => d.path && d.signedUrl && urls.set(d.path, d.signedUrl));
  }

  const registra = papel === "admin" || papel === "operador";
  const editavel = registra && o.status === "rascunho";
  const repassa = (papel === "admin" || papel === "planejador") && (o.status === "pendente" || o.status === "enviada");
  const sit = SITUACAO_OCORRENCIA[o.status];

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 sm:p-8">
      <Link href="/painel/ocorrencias" className="self-start text-sm text-apagado underline underline-offset-2">
        ← Ocorrências
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="font-mono text-sm text-apagado">
            {o.codigo} · aberta {quando(o.criado_em)}
          </span>
          <h1 className="text-3xl font-bold tracking-tight">{o.fornecedor ?? "Ocorrência"}</h1>
          <span className="text-sm text-[#3E4C55]">
            {o.agendamentos ? `Agendamento ${o.agendamentos.codigo}` : "Sem agendamento"}
            {o.agendamentos?.placa ? ` · placa ${o.agendamentos.placa}` : ""}
            {o.agendamentos?.chegou_em ? ` · chegou ${quando(o.agendamentos.chegou_em)}` : ""}
          </span>
        </div>
        <span className={`rounded-full px-3 py-1 text-sm font-bold ${sit.classe}`}>{sit.rotulo}</span>
      </div>

      {ok && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
          {ok}
        </p>
      )}
      <AvisoErro mensagem={erro} />

      {o.status !== "rascunho" && (
        <Link href={`/painel/ocorrencias/${o.id}/dossie`} className="btn-marca min-h-12 self-start">
          Abrir dossiê (imprimir ou salvar PDF)
        </Link>
      )}

      {/* Dados gerais */}
      {editavel ? (
        <form action={salvarDados} className="cartao flex flex-col gap-3 p-5">
          <input type="hidden" name="id" value={o.id} />
          {semFornecedor && (
            <label className="rotulo">
              <span>
                Fornecedor *{" "}
                <span className="font-normal text-amber-800">
                  {o.fornecedor ? `("${o.fornecedor}" não está no cadastro de fornecedores)` : "(o agendamento não tem fornecedor)"}
                </span>
              </span>
              <select name="fornecedor_id" required defaultValue="" className="campo">
                <option value="" disabled>
                  Escolha o fornecedor cadastrado
                </option>
                {fornecedores.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nome}
                  </option>
                ))}
              </select>
              <span className="text-xs font-normal text-apagado">É assim que a ocorrência chega ao planejador responsável.</span>
            </label>
          )}
          <label className="rotulo">
            Nota(s) fiscal(is)
            <input name="nota_fiscal" maxLength={200} defaultValue={o.nota_fiscal ?? ""} className="campo font-mono" />
          </label>
          <label className="rotulo">
            Resumo
            <textarea name="resumo" maxLength={2000} rows={3} defaultValue={o.resumo ?? ""} className="campo min-h-24 py-2" />
          </label>
          <BotaoEnviar classe="btn-claro self-start">Salvar</BotaoEnviar>
        </form>
      ) : (
        <section className="cartao flex flex-col gap-1 p-5 text-sm">
          <span>
            <b>Nota(s):</b> {o.nota_fiscal ?? "—"}
          </span>
          {o.resumo && <p className="whitespace-pre-line">{o.resumo}</p>}
          {o.observacao_planejador && (
            <p className="mt-2 rounded-lg bg-chao p-3">
              <b>Planejador:</b> {o.observacao_planejador}
            </p>
          )}
        </section>
      )}

      {/* Itens */}
      <section className="flex flex-col gap-3">
        <h2 className="border-b-2 border-ink pb-1 text-lg font-semibold">Itens ({itens.length})</h2>
        {itens.length === 0 && <p className="text-sm text-apagado">Nenhum item ainda.</p>}
        {itens.map((i) => (
          <div key={i.id} className="cartao flex flex-wrap items-start justify-between gap-3 p-4">
            <div className="flex min-w-0 flex-col gap-0.5 text-sm">
              <span className="font-semibold">{TIPOS_OCORRENCIA[i.tipo] ?? i.tipo}</span>
              <span className="[overflow-wrap:anywhere]">
                {i.produto} · <b>{formatarQuantidade(i.quantidade, i.unidade_medida)}</b>
              </span>
              {i.descricao && <span className="text-apagado">{i.descricao}</span>}
            </div>
            {editavel && (
              <form action={removerItem}>
                <input type="hidden" name="id" value={i.id} />
                <input type="hidden" name="ocorrencia_id" value={o.id} />
                <BotaoEnviar classe="btn border border-red-700 bg-white text-sm text-red-800" pendente="…">
                  Remover
                </BotaoEnviar>
              </form>
            )}
          </div>
        ))}
        {editavel && (
          <form action={adicionarItem} className="grid grid-cols-2 gap-3 rounded-xl border border-dashed border-[#9CA3AF] p-4 sm:grid-cols-4">
            <input type="hidden" name="ocorrencia_id" value={o.id} />
            <label className="rotulo col-span-2 text-sm">
              Tipo *
              <select name="tipo" required defaultValue="" className="campo">
                <option value="" disabled>
                  Escolha
                </option>
                {Object.entries(TIPOS_OCORRENCIA).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="rotulo text-sm">
              Quantidade
              <input name="quantidade" inputMode="decimal" maxLength={20} className="campo font-mono" />
            </label>
            <label className="rotulo text-sm">
              Unidade
              <input name="unidade_medida" maxLength={20} placeholder="cx, un, kg" className="campo" />
            </label>
            <label className="rotulo col-span-2 text-sm sm:col-span-4">
              Produto (código e/ou descrição) *
              <input name="produto" required maxLength={200} className="campo" />
            </label>
            <label className="rotulo col-span-2 text-sm sm:col-span-4">
              Detalhe
              <input name="descricao" maxLength={1000} placeholder="Ex.: caixas amassadas no palete 2" className="campo" />
            </label>
            <BotaoEnviar classe="btn-escuro col-span-2 min-h-12 sm:col-span-1" pendente="Incluindo…">
              + Incluir item
            </BotaoEnviar>
          </form>
        )}
      </section>

      {/* Fotos */}
      <section className="flex flex-col gap-3">
        <h2 className="border-b-2 border-ink pb-1 text-lg font-semibold">Fotos ({fotos.length})</h2>
        {fotos.length === 0 && <p className="text-sm text-apagado">Nenhuma foto ainda.</p>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {fotos.map((f) => {
            const url = urls.get(f.path);
            return (
              <figure key={f.id} className="cartao flex flex-col gap-1 overflow-hidden p-2">
                {url ? (
                  <a href={url} target="_blank" rel="noreferrer">
                    <img src={url} alt={f.legenda ?? "Foto da ocorrência"} className="aspect-square w-full rounded-lg object-cover" loading="lazy" />
                  </a>
                ) : (
                  <span className="flex aspect-square items-center justify-center rounded-lg bg-chao text-xs text-apagado">indisponível</span>
                )}
                {f.legenda && <figcaption className="text-xs text-[#3E4C55]">{f.legenda}</figcaption>}
                {editavel && (
                  <form action={removerFoto}>
                    <input type="hidden" name="id" value={f.id} />
                    <input type="hidden" name="ocorrencia_id" value={o.id} />
                    <BotaoEnviar classe="text-xs text-red-800 underline" pendente="…">
                      Remover
                    </BotaoEnviar>
                  </form>
                )}
              </figure>
            );
          })}
        </div>
        {editavel && <EnviarFotos ocorrenciaId={o.id} empresaId={o.empresa_id} />}
      </section>

      {/* Ações */}
      {editavel && (
        <section className="flex flex-wrap gap-2 border-t border-linha pt-4">
          <form action={mudarSituacao}>
            <input type="hidden" name="id" value={o.id} />
            <input type="hidden" name="status" value="pendente" />
            <BotaoEnviar classe="btn-marca min-h-12" pendente="Concluindo…">
              Concluir e enviar ao planejador
            </BotaoEnviar>
          </form>
          <form action={mudarSituacao}>
            <input type="hidden" name="id" value={o.id} />
            <input type="hidden" name="status" value="cancelada" />
            <BotaoEnviar classe="btn border border-red-700 bg-white text-red-800" pendente="…">
              Cancelar ocorrência
            </BotaoEnviar>
          </form>
        </section>
      )}
      {registra && o.status === "pendente" && (
        <form action={mudarSituacao} className="self-start">
          <input type="hidden" name="id" value={o.id} />
          <input type="hidden" name="status" value="rascunho" />
          <BotaoEnviar classe="btn-claro text-sm" pendente="…">
            Reabrir para corrigir
          </BotaoEnviar>
        </form>
      )}
      {repassa && (
        <section className="cartao flex flex-col gap-3 p-5">
          <h2 className="font-semibold">Repassar ao fornecedor</h2>
          <form action={mudarSituacao} className="flex flex-col gap-3">
            <input type="hidden" name="id" value={o.id} />
            <label className="rotulo text-sm">
              Observação (opcional)
              <input name="observacao" maxLength={2000} placeholder="Ex.: enviado por e-mail para comercial@fornecedor.com" className="campo" />
            </label>
            <div className="flex flex-wrap gap-2">
              {o.status === "pendente" && (
                <BotaoEnviar classe="btn-marca min-h-12" pendente="Salvando…" nome="status" valor="enviada">
                  Marcar como enviada ao fornecedor
                </BotaoEnviar>
              )}
              <BotaoEnviar classe="btn-claro min-h-12" pendente="Salvando…" nome="status" valor="encerrada">
                Encerrar (resolvida)
              </BotaoEnviar>
            </div>
          </form>
          {o.enviada_em && <span className="text-sm text-apagado">Enviada ao fornecedor em {quando(o.enviada_em)}.</span>}
        </section>
      )}
    </main>
  );
}
