"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { hojeISO, somarDias } from "@/lib/datas";
import { traduzirErroDb } from "@/lib/erros-db";
import { ehEtapa, type ItemConferencia } from "@/lib/recebimento";
import { createClient } from "@/lib/supabase/server";

function irPara(id: string, tipo: "erro" | "aviso", mensagem: string, origem?: string): never {
  const base =
    origem === "/painel/fiscal" || origem === "/painel/agenda"
      ? origem
      : `/painel/recebimento/${encodeURIComponent(id)}`;
  const url = new URL(base, "http://x");
  url.searchParams.set(tipo, mensagem);
  redirect(url.pathname + url.search);
}

function origemDe(formData: FormData): string | undefined {
  const origem = formData.get("origem");
  return origem === "/painel/fiscal" || origem === "/painel/agenda" ? origem : undefined;
}

function idValido(v: FormDataEntryValue | null): string {
  const s = typeof v === "string" ? v : "";
  return /^[0-9a-f-]{36}$/i.test(s) ? s : "";
}

/** "14:30" → instante de hoje (ou de ontem, se ainda não chegou essa hora) no horário de São Paulo. */
function instanteDe(horario: string): string | null {
  const m = horario.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  const hoje = hojeISO();
  let alvo = new Date(`${hoje}T${m[1]}:${m[2]}:00-03:00`);
  // Turno da noite: 23:50 digitado depois da meia-noite vale para ontem
  if (alvo.getTime() > Date.now() + 60_000) alvo = new Date(`${somarDias(hoje, -1)}T${m[1]}:${m[2]}:00-03:00`);
  return alvo.toISOString();
}

/** Registra o resultado da conferência de documentos (todos OK ou pendência com motivo). */
export async function conferirDocumentos(formData: FormData) {
  const id = idValido(formData.get("id"));
  const origem = origemDe(formData);
  if (!id) redirect(origem ?? "/painel/recebimento");
  const itens: ItemConferencia[] = [];
  for (let i = 0; i < 20; i++) {
    const nome = formData.get(`item_${i}`);
    if (typeof nome !== "string") break;
    itens.push({ item: nome, ok: formData.get(`ok_${i}`) === "on" });
  }
  const observacao = String(formData.get("observacao") ?? "").trim().slice(0, 500) || null;

  // Duas saídas claras na tela do fiscal: liberar exige tudo OK; pendência exige
  // algum item não OK (e a observação, que o banco também cobra).
  const saida = String(formData.get("saida") ?? "");
  if (saida === "liberar" && itens.some((i) => !i.ok)) {
    irPara(
      id,
      "erro",
      "Para liberar para o recebimento, marque todos os itens como corretos. Se algo não está OK, use Marcar pendência e explique na observação.",
      origem,
    );
  }
  if (saida === "pendencia" && itens.every((i) => i.ok)) {
    irPara(id, "erro", "Para marcar pendência, desmarque o item que não está correto e explique na observação.", origem);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("registrar_conferencia_docs", {
    p_agendamento: id,
    p_itens: itens,
    p_observacao: observacao,
  });
  if (error) irPara(id, "erro", traduzirErroDb(error), origem);
  revalidatePath("/painel", "layout");
  irPara(
    id,
    "aviso",
    data === "ok"
      ? "Documentos liberados. O veículo já aparece no Recebimento para a equipe do armazém chamar para a doca."
      : "Pendência registrada. O veículo não vai para o armazém; depois do ajuste, confira de novo aqui.",
    origem,
  );
}

/** Admin libera a carga sem conferir os documentos (urgência), com motivo. */
export async function dispensarDocumentos(formData: FormData) {
  const id = idValido(formData.get("id"));
  const origem = origemDe(formData);
  if (!id) redirect(origem ?? "/painel/recebimento");
  const motivo = String(formData.get("motivo") ?? "").trim().slice(0, 300);
  const supabase = await createClient();
  const { error } = await supabase.rpc("dispensar_conferencia_docs", { p_agendamento: id, p_motivo: motivo });
  if (error) irPara(id, "erro", traduzirErroDb(error), origem);
  revalidatePath("/painel", "layout");
  irPara(id, "aviso", "Conferência dispensada. O veículo já aparece no Recebimento; o motivo ficou no histórico.", origem);
}

/** Carimba uma etapa do protocolo (hora agora ou informada, e responsável). */
export async function carimbarEtapa(formData: FormData) {
  const id = idValido(formData.get("id"));
  if (!id) redirect("/painel/recebimento");
  const etapa = String(formData.get("etapa") ?? "");
  if (!ehEtapa(etapa)) irPara(id, "erro", "Etapa inválida.");
  const responsavel = String(formData.get("responsavel") ?? "").trim().slice(0, 80) || null;
  const horario = String(formData.get("horario") ?? "").trim();
  let em: string | null = null;
  if (horario) {
    em = instanteDe(horario);
    if (!em) irPara(id, "erro", "Horário inválido. Use o formato 14:30.");
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("registrar_etapa", {
    p_agendamento: id,
    p_etapa: etapa,
    p_responsavel: responsavel,
    p_em: em,
  });
  if (error) irPara(id, "erro", traduzirErroDb(error));
  revalidatePath("/painel", "layout");
  redirect(`/painel/recebimento/${id}`);
}

export async function desfazerEtapa(formData: FormData) {
  const id = idValido(formData.get("id"));
  if (!id) redirect("/painel/recebimento");
  const etapa = String(formData.get("etapa") ?? "");
  if (!ehEtapa(etapa)) irPara(id, "erro", "Etapa inválida.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("desfazer_etapa", { p_agendamento: id, p_etapa: etapa });
  if (error) irPara(id, "erro", traduzirErroDb(error));
  revalidatePath("/painel", "layout");
  redirect(`/painel/recebimento/${id}`);
}
