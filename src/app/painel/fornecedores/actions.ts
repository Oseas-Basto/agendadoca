"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cnpjValido } from "@/lib/cnpj";
import { createClient } from "@/lib/supabase/server";

function voltar(tipo: "ok" | "erro", msg: string): never {
  redirect(`/painel/fornecedores?${tipo}=${encodeURIComponent(msg)}`);
}

function texto(fd: FormData, campo: string, max = 120) {
  return String(fd.get(campo) ?? "").trim().slice(0, max);
}

async function contexto() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: perfil } = await supabase.from("usuarios").select("empresa_id, papel").eq("id", user.id).maybeSingle();
  if (!perfil || perfil.papel !== "admin") voltar("erro", "Só administradores cadastram fornecedores.");
  return { supabase, empresaId: perfil.empresa_id as string, usuarioId: user.id };
}

function erroBanco(error: { message: string; code?: string }): never {
  if (error.code === "23505") voltar("erro", "Já existe um fornecedor com esse CNPJ.");
  if (error.code === "23514") voltar("erro", "Confira os dados: o CNPJ precisa ter 14 números.");
  if (error.message.includes("row-level security")) voltar("erro", "O planejador escolhido não é um planejador ativo da sua empresa.");
  voltar("erro", "Não foi possível salvar. Tente de novo.");
}

export async function criarFornecedor(fd: FormData) {
  const { supabase, empresaId } = await contexto();
  const nome = texto(fd, "nome");
  const cnpj = texto(fd, "cnpj", 20).replace(/\D/g, "");
  const planejador = texto(fd, "planejador_id", 40) || null;
  if (nome.length < 2) voltar("erro", "Informe o nome do fornecedor.");
  if (!cnpjValido(cnpj)) voltar("erro", "CNPJ inválido. Confira os números.");
  const { error } = await supabase.from("fornecedores").insert({ empresa_id: empresaId, nome, cnpj, planejador_id: planejador });
  if (error) erroBanco(error);
  revalidatePath("/painel", "layout");
  voltar("ok", `${nome} cadastrado. Agora convide o usuário do fornecedor.`);
}

export async function salvarFornecedor(fd: FormData) {
  const { supabase } = await contexto();
  const nome = texto(fd, "nome");
  if (nome.length < 2) voltar("erro", "Informe o nome do fornecedor.");
  const { error } = await supabase
    .from("fornecedores")
    .update({ nome, planejador_id: texto(fd, "planejador_id", 40) || null, ativo: fd.get("ativo") === "on" })
    .eq("id", texto(fd, "id", 40));
  if (error) erroBanco(error);
  revalidatePath("/painel", "layout");
  voltar("ok", `${nome} salvo.`);
}

export async function convidarUsuarioFornecedor(fd: FormData) {
  const { supabase, empresaId, usuarioId } = await contexto();
  const email = texto(fd, "email", 200).toLowerCase();
  const fornecedorId = texto(fd, "fornecedor_id", 40);
  if (!/^\S+@\S+\.\S+$/.test(email)) voltar("erro", "Informe um e-mail válido.");
  const { data: daEquipe } = await supabase.from("usuarios").select("id").eq("email", email).maybeSingle();
  if (daEquipe) voltar("erro", "Esse e-mail é de alguém da equipe. Use outro e-mail para o fornecedor.");

  // Convite vencido para o mesmo e-mail sai da frente
  await supabase.from("convites").delete().eq("email", email).is("aceito_em", null).lt("expira_em", new Date().toISOString());
  const { error } = await supabase
    .from("convites")
    .insert({ empresa_id: empresaId, email, papel: "operador", fornecedor_id: fornecedorId, criado_por: usuarioId });
  if (error) {
    if (error.code === "23505") voltar("erro", "Já existe um convite pendente para esse e-mail.");
    voltar("erro", "Não foi possível criar o convite.");
  }
  revalidatePath("/painel/fornecedores");
  voltar("ok", `Convite criado para ${email}. Copie o link e envie para o fornecedor.`);
}

export async function cancelarConviteFornecedor(fd: FormData) {
  const { supabase } = await contexto();
  await supabase.from("convites").delete().eq("id", texto(fd, "id", 40)).is("aceito_em", null);
  revalidatePath("/painel/fornecedores");
  voltar("ok", "Convite cancelado.");
}

export async function removerUsuarioFornecedor(fd: FormData) {
  const { supabase } = await contexto();
  const { error } = await supabase.rpc("remover_usuario_fornecedor", { p_usuario: texto(fd, "id", 40) });
  if (error) voltar("erro", "Não foi possível remover o acesso.");
  revalidatePath("/painel/fornecedores");
  voltar("ok", "Acesso removido. Essa pessoa não entra mais no link de agendamento.");
}

export async function desbloquearFornecedor(fd: FormData) {
  const { supabase } = await contexto();
  const { error } = await supabase.rpc("desbloquear_fornecedor", { p_fornecedor: texto(fd, "id", 40) });
  if (error) voltar("erro", "Não foi possível desbloquear.");
  revalidatePath("/painel/fornecedores");
  voltar("ok", "Fornecedor desbloqueado e faltas zeradas.");
}
