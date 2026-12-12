"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { soDigitos, type MotoristaCadastrado } from "@/lib/motoristas";
import type { Status } from "@/lib/tipos";

const SEM_PERMISSAO = "Seu usuário não tem permissão para essa ação.";

// "em_doca" só pelo chamarParaDoca (precisa da doca)
const PERMITIDOS: Status[] = ["confirmado", "liberado", "concluido", "cancelado", "no_show"];

/** Volta para a tela de origem com uma mensagem de erro na URL. */
function voltarComErro(origem: string, mensagem: string): never {
  const url = new URL(origem, "http://x");
  url.searchParams.set("erro", mensagem);
  redirect(url.pathname + url.search);
}

function origemSegura(valor: FormDataEntryValue | null): string {
  const s = typeof valor === "string" ? valor : "";
  return s.startsWith("/painel") ? s : "/painel/agenda";
}

/** Avança o status de um agendamento. O banco recusa saltos inválidos. */
export async function mudarStatus(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "") as Status;
  const origem = origemSegura(formData.get("origem"));

  if (!id || !PERMITIDOS.includes(status)) voltarComErro(origem, "Ação inválida.");

  const supabase = await createClient();
  const { data, error } = await supabase.from("agendamentos").update({ status }).eq("id", id).select("id");
  if (error) voltarComErro(origem, traduzirErro(error));
  if (!data?.length) voltarComErro(origem, SEM_PERMISSAO);

  revalidatePath("/painel", "layout");
  redirect(origem);
}

/** Recusa uma solicitação guardando o motivo (vai na mensagem ao motorista). */
export async function recusar(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const motivo = String(formData.get("motivo") ?? "").trim().slice(0, 300);
  const origem = origemSegura(formData.get("origem"));

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agendamentos")
    .update({ status: "recusado", motivo_recusa: motivo || null })
    .eq("id", id)
    .select("id");
  if (error) voltarComErro(origem, traduzirErro(error));
  if (!data?.length) voltarComErro(origem, SEM_PERMISSAO);

  revalidatePath("/painel", "layout");
  redirect(origem);
}

/** Chama o caminhão que está no pátio para a doca escolhida pelo operador. */
export async function chamarParaDoca(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const docaId = String(formData.get("doca_id") ?? "");
  const origem = origemSegura(formData.get("origem"));
  if (!id) voltarComErro(origem, "Ação inválida.");
  if (!docaId) voltarComErro(origem, "Escolha a doca para chamar o caminhão.");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agendamentos")
    .update({ status: "em_doca", doca_id: docaId })
    .eq("id", id)
    .eq("status", "chegou")
    .select("id");
  if (error) voltarComErro(origem, traduzirErro(error));
  if (!data?.length) voltarComErro(origem, "Esse caminhão já foi chamado ou mudou de situação. Atualize a página.");

  revalidatePath("/painel", "layout");
  redirect(origem);
}

/** Troca a doca de um caminhão que já está em doca. */
export async function trocarDoca(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const docaId = String(formData.get("doca_id") ?? "");
  const origem = origemSegura(formData.get("origem"));
  if (!id || !docaId) voltarComErro(origem, "Escolha a nova doca.");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agendamentos")
    .update({ doca_id: docaId })
    .eq("id", id)
    .eq("status", "em_doca")
    .select("id");
  if (error) voltarComErro(origem, traduzirErro(error));
  if (!data?.length) voltarComErro(origem, "Esse caminhão não está mais na doca. Atualize a página.");

  revalidatePath("/painel", "layout");
  redirect(origem);
}

/**
 * Busca o motorista no cadastro da portaria pelo documento (RG ou CPF).
 * Devolve null se não cadastrado ou se a migration 0028 ainda não rodou —
 * a busca é só uma ajuda, o check-in funciona sem ela.
 */
export async function buscarMotoristaPortaria(documento: string): Promise<MotoristaCadastrado | null> {
  const digitos = soDigitos(documento);
  if (digitos.length < 5) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("buscar_motorista_portaria", { p_documento: digitos });
  const achado = (data as { nome: string; foto: string | null; ultima_utilizacao_em: string }[] | null)?.[0];
  if (error || !achado) return null;
  let fotoUrl: string | null = null;
  if (achado.foto) {
    const { data: assinada } = await supabase.storage.from("fotos").createSignedUrl(achado.foto, 3600);
    fotoUrl = assinada?.signedUrl ?? null;
  }
  return { nome: achado.nome, foto: achado.foto, fotoUrl, ultimaUtilizacao: achado.ultima_utilizacao_em };
}

/** Migration 0028 ainda não rodada: a função nova (com documento) não existe no banco. */
function funcaoComDocumentoAusente(error: { code?: string; message: string }): boolean {
  return error.code === "PGRST202" || /could not find the function/i.test(error.message);
}

/** Check-in do caminhão agendado (preenche placa/motorista se o fornecedor não informou). */
export async function fazerCheckin(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const origem = origemSegura(formData.get("origem"));
  const placa = String(formData.get("placa") ?? "").trim() || null;
  const motorista = String(formData.get("motorista_nome") ?? "").trim() || null;
  const documento = String(formData.get("motorista_documento") ?? "").trim() || null;
  const transportadora = String(formData.get("transportadora") ?? "").trim() || null;
  const foto = String(formData.get("foto") ?? "").trim() || null;

  const supabase = await createClient();
  let { data: semAprovacao, error } = await supabase.rpc("fazer_checkin", {
    p_agendamento: id,
    p_placa: placa,
    p_motorista_nome: motorista,
    p_transportadora: transportadora,
    p_foto: foto,
    p_motorista_documento: documento,
  });
  if (error && funcaoComDocumentoAusente(error)) {
    // Sem a migration 0028, check-in segue como antes (só não cadastra o motorista)
    ({ data: semAprovacao, error } = await supabase.rpc("fazer_checkin", {
      p_agendamento: id,
      p_placa: placa,
      p_motorista_nome: motorista,
      p_transportadora: transportadora,
      p_foto: foto,
    }));
  }
  if (error) voltarComErro(origem, traduzirErro(error));

  revalidatePath("/painel", "layout");
  const url = new URL(origem, "http://x");
  url.searchParams.set(
    "aviso",
    semAprovacao
      ? "Check-in feito, mas o agendamento ainda não estava aprovado. Avise o operador agora: ele precisa liberar a entrada."
      : "Check-in feito. O caminhão está no pátio aguardando o operador chamar para a doca.",
  );
  redirect(url.pathname + url.search);
}

const TIPOS_ENTRADA = ["veiculo_sem_agendamento", "outra_entrega", "visitante"];

/** Check-in sem agendamento: veículo que não agendou ou outra entrega, com setor de destino. */
export async function registrarEntrada(formData: FormData) {
  const origem = "/painel/portaria/entrada";
  const campo = (n: string, max: number) => String(formData.get(n) ?? "").trim().slice(0, max);
  const tipo = campo("tipo", 40);
  const setor = campo("setor", 60);
  const pessoa = campo("pessoa_nome", 120);
  const placa = campo("placa", 10).replace(/[^a-zA-Z0-9]/g, "").toUpperCase() || null;

  if (!TIPOS_ENTRADA.includes(tipo)) voltarComErro(origem, "Escolha o tipo de entrada.");
  if (setor.length < 2) voltarComErro(origem, "Informe o setor de destino.");
  if (pessoa.length < 2) voltarComErro(origem, "Informe o nome da pessoa.");
  if (tipo === "veiculo_sem_agendamento" && !placa) voltarComErro(origem, "Informe a placa do veículo.");
  if (placa && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(placa)) voltarComErro(origem, "Placa inválida. Use o formato ABC1234 ou ABC1D23.");

  const supabase = await createClient();
  const { data: unidade } = await supabase
    .from("unidades")
    .select("id, empresa_id")
    .order("criado_em")
    .limit(1)
    .maybeSingle();
  if (!unidade) voltarComErro(origem, "Unidade não encontrada.");

  const { error } = await supabase.from("entradas").insert({
    empresa_id: unidade.empresa_id,
    unidade_id: unidade.id,
    setor,
    tipo,
    placa,
    pessoa_nome: pessoa,
    empresa_origem: campo("empresa_origem", 120) || null,
    nota_fiscal: campo("nota_fiscal", 60) || null,
    observacao: campo("observacao", 300) || null,
    foto: campo("foto", 200) || null,
  });
  if (error) voltarComErro(origem, traduzirErro(error));

  revalidatePath("/painel", "layout");
  redirect("/painel/portaria?aba=patio");
}

/** Operador libera o caminhão que chegou sem o agendamento aprovado. */
export async function liberarChegada(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const origem = origemSegura(formData.get("origem"));
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("agendamentos")
    .update({ precisa_liberacao: false })
    .eq("id", id)
    .eq("precisa_liberacao", true)
    .select("id");
  if (error) voltarComErro(origem, traduzirErro(error));
  if (!data?.length) voltarComErro(origem, "Essa entrada já foi liberada ou mudou de situação. Atualize a página.");
  revalidatePath("/painel", "layout");
  redirect(origem);
}

/**
 * Portaria registra a chegada de veículo agendado para data futura.
 * Não é check-in: abre um caso para o recebimento decidir o encaixe.
 */
export async function registrarChegadaAntecipada(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const origem = origemSegura(formData.get("origem"));
  const placa = String(formData.get("placa") ?? "").trim() || null;
  const motorista = String(formData.get("motorista_nome") ?? "").trim() || null;
  const documento = String(formData.get("motorista_documento") ?? "").trim() || null;
  const transportadora = String(formData.get("transportadora") ?? "").trim() || null;
  const foto = String(formData.get("foto") ?? "").trim() || null;

  const supabase = await createClient();
  let { error } = await supabase.rpc("registrar_chegada_antecipada", {
    p_agendamento: id,
    p_placa: placa,
    p_motorista_nome: motorista,
    p_transportadora: transportadora,
    p_foto: foto,
    p_motorista_documento: documento,
  });
  if (error && funcaoComDocumentoAusente(error)) {
    // Sem a migration 0028, o registro segue como antes (só não cadastra o motorista)
    ({ error } = await supabase.rpc("registrar_chegada_antecipada", {
      p_agendamento: id,
      p_placa: placa,
      p_motorista_nome: motorista,
      p_transportadora: transportadora,
      p_foto: foto,
    }));
  }
  if (error) voltarComErro(origem, traduzirErro(error));

  revalidatePath("/painel", "layout");
  const url = new URL(origem, "http://x");
  url.searchParams.set(
    "aviso",
    "Chegada antecipada registrada. Avise o operador: o recebimento decide se encaixa na agenda de hoje ou recusa o veículo.",
  );
  redirect(url.pathname + url.search);
}

/** Recebimento decide o caso: encaixar na agenda do dia ou recusar (agendamento mantido). */
export async function decidirChegadaAntecipada(formData: FormData) {
  const caso = String(formData.get("caso") ?? "");
  const decisao = String(formData.get("decisao") ?? "");
  const motivo = String(formData.get("motivo") ?? "").trim().slice(0, 300) || null;
  const origem = origemSegura(formData.get("origem"));
  if (!caso || !["encaixar", "recusar"].includes(decisao)) voltarComErro(origem, "Ação inválida.");

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("decidir_chegada_antecipada", {
    p_caso: caso,
    p_decisao: decisao,
    p_motivo: motivo,
  });
  if (error) voltarComErro(origem, traduzirErro(error));

  revalidatePath("/painel", "layout");
  const url = new URL(origem, "http://x");
  url.searchParams.set(
    "aviso",
    data === "encaixado"
      ? "Veículo encaixado na agenda de hoje. A portaria já pode fazer o check-in."
      : "Veículo recusado. O agendamento continua valendo para a data original; avise a portaria.",
  );
  redirect(url.pathname + url.search);
}

export async function registrarSaidaEntrada(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const origem = origemSegura(formData.get("origem"));
  const supabase = await createClient();
  const { error } = await supabase.rpc("registrar_saida_entrada", { p_entrada: id });
  if (error) voltarComErro(origem, traduzirErro(error));
  revalidatePath("/painel", "layout");
  redirect(origem);
}

export async function sair() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

function traduzirErro({ message: msg, code }: { message: string; code?: string }): string {
  // Regras do banco com mensagem pronta (AD001 lotado, AD002 doca, AD003 configuração)
  if (code?.startsWith("AD")) return msg;
  if (code === "23505" && msg.includes("agendamentos_doca_ocupada")) return "Essa doca acabou de ser ocupada. Escolha outra.";
  // Recusas do banco por papel ("Sem permissão: a portaria só registra ...")
  const permissao = msg.match(/Sem permissão: (.+)/);
  if (permissao) return permissao[1].charAt(0).toUpperCase() + permissao[1].slice(1);
  if (msg.includes("row-level security")) return SEM_PERMISSAO;
  if (msg.includes("Mudança de status inválida")) return "Esse agendamento mudou de situação. Atualize a página.";
  if (code === "P0001") return msg;
  return "Não foi possível salvar. Tente de novo.";
}
