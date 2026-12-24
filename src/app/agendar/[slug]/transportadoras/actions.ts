"use server";

import { cnpjValido } from "@/lib/cnpj";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { soDigitos, zapComPais, zapValido } from "@/lib/telefone";
import type { Conta } from "../conta";

function texto(fd: FormData, campo: string, max = 120) {
  return String(fd.get(campo) ?? "").trim().slice(0, max);
}

function slugValido(fd: FormData): string {
  const slug = texto(fd, "slug", 60);
  if (!/^[a-z0-9-]{3,60}$/.test(slug)) redirect("/");
  return slug;
}

function voltar(slug: string, tipo: "ok" | "erro", msg: string, ancora = ""): never {
  redirect(`/agendar/${slug}/transportadoras?${tipo}=${encodeURIComponent(msg)}${ancora ? `#${ancora}` : ""}`);
}

/** Cliente do Supabase com o fornecedor logado; a segurança por linha restringe tudo a ele. */
async function contexto(slug: string) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("minha_conta_no_link", { p_slug: slug });
  const conta = (data as Conta[] | null)?.[0];
  if (!conta || conta.tipo !== "fornecedor" || !conta.fornecedor_id || !conta.empresa_id) {
    redirect(`/agendar/${slug}/entrar`);
  }
  return { supabase, fornecedorId: conta.fornecedor_id, empresaId: conta.empresa_id };
}

function concluir(slug: string, msg: string, ancora: string): never {
  revalidatePath(`/agendar/${slug}`, "layout");
  voltar(slug, "ok", msg, ancora);
}

// ---------------------------------------------------------------------
export async function criarTransportadora(fd: FormData) {
  const slug = slugValido(fd);
  const { supabase, fornecedorId, empresaId } = await contexto(slug);
  const nome = texto(fd, "nome", 80);
  const cnpj = soDigitos(texto(fd, "cnpj", 30));
  const email = texto(fd, "email", 120).toLowerCase();
  const zap = soDigitos(texto(fd, "telefone", 30));
  if (nome.length < 2) voltar(slug, "erro", "Informe o nome da transportadora.", "nova");
  if (!cnpjValido(cnpj)) voltar(slug, "erro", "CNPJ inválido. Confira os números.", "nova");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) voltar(slug, "erro", "E-mail inválido. Confira o endereço.", "nova");
  if (zap && !zapValido(zap)) voltar(slug, "erro", "Telefone inválido. Use DDD + número (ex.: 11 98765-4321).", "nova");

  const { data, error } = await supabase
    .from("transportadoras")
    .insert({ empresa_id: empresaId, fornecedor_id: fornecedorId, nome, cnpj, email: email || null, whatsapp: zap ? zapComPais(zap) : null })
    .select("id")
    .single();
  if (error) {
    voltar(slug, "erro", error.code === "23505" ? "Você já cadastrou uma transportadora com esse CNPJ." : "Não foi possível cadastrar.", "nova");
  }
  concluir(slug, `${nome} cadastrada. Agora cadastre os motoristas dela.`, `t-${data.id}`);
}

export async function salvarTransportadora(fd: FormData) {
  const slug = slugValido(fd);
  const { supabase } = await contexto(slug);
  const id = texto(fd, "id", 40);
  const nome = texto(fd, "nome", 80);
  const cnpj = soDigitos(texto(fd, "cnpj", 30));
  const email = texto(fd, "email", 120).toLowerCase();
  const zap = soDigitos(texto(fd, "telefone", 30));
  if (nome.length < 2) voltar(slug, "erro", "Informe o nome da transportadora.", `t-${id}`);
  if (!cnpjValido(cnpj)) voltar(slug, "erro", "CNPJ inválido. Confira os números.", `t-${id}`);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) voltar(slug, "erro", "E-mail inválido. Confira o endereço.", `t-${id}`);
  if (zap && !zapValido(zap)) voltar(slug, "erro", "Telefone inválido. Use DDD + número (ex.: 11 98765-4321).", `t-${id}`);

  const { error } = await supabase
    .from("transportadoras")
    .update({ nome, cnpj, email: email || null, whatsapp: zap ? zapComPais(zap) : null, ativa: fd.get("ativa") === "on" })
    .eq("id", id);
  if (error) voltar(slug, "erro", error.code === "23505" ? "Você já cadastrou uma transportadora com esse CNPJ." : "Não foi possível salvar.", `t-${id}`);
  concluir(slug, `${nome} salva.`, `t-${id}`);
}

export async function criarMotorista(fd: FormData) {
  const slug = slugValido(fd);
  const { supabase, empresaId } = await contexto(slug);
  const transportadoraId = texto(fd, "transportadora_id", 40);
  const nome = texto(fd, "nome", 80);
  const zap = soDigitos(texto(fd, "whatsapp", 30));
  const ancora = `t-${transportadoraId}`;
  if (nome.length < 2) voltar(slug, "erro", "Informe o nome do motorista.", ancora);
  if (!zapValido(zap)) voltar(slug, "erro", "Informe o WhatsApp do motorista com DDD (ex.: 11 98765-4321).", ancora);

  const { error } = await supabase
    .from("motoristas")
    .insert({ empresa_id: empresaId, transportadora_id: transportadoraId, nome, whatsapp: zapComPais(zap) });
  if (error) {
    voltar(slug, "erro", error.code === "23505" ? "Esse WhatsApp já está cadastrado nessa transportadora." : "Não foi possível cadastrar.", ancora);
  }
  concluir(slug, `Motorista ${nome} cadastrado.`, ancora);
}

export async function salvarMotorista(fd: FormData) {
  const slug = slugValido(fd);
  const { supabase } = await contexto(slug);
  const id = texto(fd, "id", 40);
  const ancora = `t-${texto(fd, "transportadora_id", 40)}`;
  const nome = texto(fd, "nome", 80);
  const zap = soDigitos(texto(fd, "whatsapp", 30));
  if (nome.length < 2) voltar(slug, "erro", "Informe o nome do motorista.", ancora);
  if (!zapValido(zap)) voltar(slug, "erro", "Informe o WhatsApp do motorista com DDD (ex.: 11 98765-4321).", ancora);

  const { error } = await supabase
    .from("motoristas")
    .update({ nome, whatsapp: zapComPais(zap), ativo: fd.get("ativo") === "on" })
    .eq("id", id);
  if (error) {
    voltar(slug, "erro", error.code === "23505" ? "Esse WhatsApp já está em outro motorista dessa transportadora." : "Não foi possível salvar.", ancora);
  }
  concluir(slug, `Motorista ${nome} salvo.`, ancora);
}
