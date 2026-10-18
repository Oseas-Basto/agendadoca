"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** Cancela um agendamento (admin: qualquer um; planejador: os dos fornecedores dele e os que criou). */
export async function cancelarAgendamento(fd: FormData) {
  const id = String(fd.get("id") ?? "");
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancelar_agendamento_interno", { p_agendamento: id });
  if (error) {
    // Mensagens das regras do banco já vêm prontas para o usuário; o resto vira uma mensagem genérica
    const msg = error.code === "P0001" || error.code?.startsWith("AD") ? error.message : "Não foi possível cancelar. Tente de novo.";
    redirect(`/painel/agendamentos?erro=${encodeURIComponent(msg)}`);
  }
  revalidatePath("/painel", "layout");
  redirect(`/painel/agendamentos?ok=${encodeURIComponent("Agendamento cancelado.")}`);
}
