"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { TIPOS_OCORRENCIA } from "@/lib/ocorrencias";
import { createClient } from "@/lib/supabase/server";

function texto(fd: FormData, campo: string, max = 200) {
  return String(fd.get(campo) ?? "").trim().slice(0, max);
}

function uuid(v: string) {
  return /^[0-9a-f-]{36}$/i.test(v) ? v : "";
}

function voltar(id: string, tipo: "ok" | "erro", msg: string): never {
  redirect(`/painel/ocorrencias/${id}?${tipo}=${encodeURIComponent(msg)}`);
}

function mensagem(error: { message: string; code?: string }, padrao: string) {
  if (error.code === "P0001") return error.message;
  if (error.message.includes("row-level security")) return "Sem permissão: esta ocorrência não pode mais ser alterada.";
  return padrao;
}

export async function criarOcorrencia(fd: FormData) {
  const agendamentoId = uuid(texto(fd, "agendamento_id", 40)) || null;
  const fornecedorId = uuid(texto(fd, "fornecedor_id", 40)) || null;
  if (!agendamentoId && !fornecedorId) {
    redirect(`/painel/ocorrencias/nova?erro=${encodeURIComponent("Escolha o agendamento ou o fornecedor.")}`);
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [{ data: perfil }, { data: unidade }] = await Promise.all([
    supabase.from("usuarios").select("empresa_id").eq("id", user?.id ?? "").maybeSingle(),
    supabase.from("unidades").select("id").order("criado_em").limit(1).maybeSingle(),
  ]);
  if (!perfil || !unidade) redirect("/painel");

  const { data, error } = await supabase
    .from("ocorrencias")
    .insert({
      empresa_id: perfil.empresa_id,
      unidade_id: unidade.id,
      agendamento_id: agendamentoId,
      fornecedor_id: agendamentoId ? null : fornecedorId,
      nota_fiscal: texto(fd, "nota_fiscal", 200) || null,
      resumo: texto(fd, "resumo", 2000) || null,
    })
    .select("id")
    .single();
  if (error || !data) {
    redirect(`/painel/ocorrencias/nova?erro=${encodeURIComponent(error ? mensagem(error, "Não foi possível criar a ocorrência.") : "Erro.")}`);
  }
  revalidatePath("/painel/ocorrencias");
  redirect(`/painel/ocorrencias/${data.id}?ok=${encodeURIComponent("Ocorrência criada. Agora inclua os itens e as fotos.")}`);
}

export async function salvarDados(fd: FormData) {
  const id = uuid(texto(fd, "id", 40));
  const supabase = await createClient();
  const mudancas: Record<string, string | null> = {
    nota_fiscal: texto(fd, "nota_fiscal", 200) || null,
    resumo: texto(fd, "resumo", 2000) || null,
  };
  // Só vem quando o agendamento não tem fornecedor cadastrado
  const fornecedor = uuid(texto(fd, "fornecedor_id", 40));
  if (fornecedor) mudancas.fornecedor_id = fornecedor;
  const { data, error } = await supabase
    .from("ocorrencias")
    .update(mudancas)
    .eq("id", id)
    .select("id");
  if (error || !data?.length) voltar(id, "erro", error ? mensagem(error, "Não foi possível salvar.") : "Sem permissão.");
  voltar(id, "ok", "Dados salvos.");
}

export async function adicionarItem(fd: FormData) {
  const id = uuid(texto(fd, "ocorrencia_id", 40));
  const tipo = texto(fd, "tipo", 30);
  const produto = texto(fd, "produto", 200);
  const qtdTexto = texto(fd, "quantidade", 20).replace(",", ".");
  const quantidade = qtdTexto === "" ? null : Number(qtdTexto);
  if (!(tipo in TIPOS_OCORRENCIA)) voltar(id, "erro", "Escolha o tipo de ocorrência.");
  if (!produto) voltar(id, "erro", "Informe o produto (código ou descrição).");
  if (quantidade !== null && !(quantidade >= 0 && quantidade <= 100000000)) voltar(id, "erro", "Quantidade inválida.");

  const supabase = await createClient();
  const { data: oc } = await supabase.from("ocorrencias").select("empresa_id").eq("id", id).maybeSingle();
  if (!oc) voltar(id, "erro", "Ocorrência não encontrada.");
  const { error } = await supabase.from("ocorrencia_itens").insert({
    ocorrencia_id: id,
    empresa_id: oc.empresa_id,
    tipo,
    produto,
    quantidade,
    unidade_medida: texto(fd, "unidade_medida", 20) || null,
    descricao: texto(fd, "descricao", 1000) || null,
  });
  if (error) voltar(id, "erro", mensagem(error, "Não foi possível incluir o item."));
  revalidatePath(`/painel/ocorrencias/${id}`);
  voltar(id, "ok", "Item incluído.");
}

export async function removerItem(fd: FormData) {
  const id = uuid(texto(fd, "ocorrencia_id", 40));
  const supabase = await createClient();
  const { data, error } = await supabase.from("ocorrencia_itens").delete().eq("id", uuid(texto(fd, "id", 40))).select("id");
  if (error || !data?.length) voltar(id, "erro", "Não foi possível remover o item.");
  voltar(id, "ok", "Item removido.");
}

export async function removerFoto(fd: FormData) {
  const id = uuid(texto(fd, "ocorrencia_id", 40));
  const supabase = await createClient();
  const { data, error } = await supabase.from("ocorrencia_fotos").delete().eq("id", uuid(texto(fd, "id", 40))).select("id");
  if (error || !data?.length) voltar(id, "erro", "Não foi possível remover a foto.");
  voltar(id, "ok", "Foto removida.");
}

const MENSAGENS: Record<string, string> = {
  pendente: "Ocorrência concluída. O planejador do fornecedor já pode abrir o dossiê.",
  enviada: "Marcada como enviada ao fornecedor.",
  encerrada: "Ocorrência encerrada.",
  cancelada: "Ocorrência cancelada.",
  rascunho: "Ocorrência reaberta para correção.",
};

export async function mudarSituacao(fd: FormData) {
  const id = uuid(texto(fd, "id", 40));
  const status = texto(fd, "status", 20);
  // A lista de Ocorrências também tem as ações no cartão expandido; nesse
  // caso volta para a lista (no mesmo filtro) em vez do detalhe.
  const paraLista = texto(fd, "voltar_para", 10) === "lista";
  const ver = texto(fd, "ver", 20) === "encerradas" ? "encerradas" : "abertas";
  const destino = (tipo: "ok" | "erro", msg: string): never => {
    if (paraLista) redirect(`/painel/ocorrencias?ver=${ver}&${tipo}=${encodeURIComponent(msg)}`);
    voltar(id, tipo, msg);
  };
  if (!(status in MENSAGENS)) destino("erro", "Ação inválida.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("mudar_ocorrencia", {
    p_ocorrencia: id,
    p_status: status,
    p_observacao: texto(fd, "observacao", 2000) || null,
  });
  if (error) destino("erro", mensagem(error, "Não foi possível mudar a situação."));
  revalidatePath("/painel", "layout");
  destino("ok", MENSAGENS[status]);
}
