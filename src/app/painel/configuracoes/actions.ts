"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

const OPERACOES_DOCA = ["recebimento", "expedicao", "ambas"];

/** Volta para a tela de configurações com uma mensagem. */
function voltar(tipo: "ok" | "erro", mensagem: string, ancora = ""): never {
  redirect(`/painel/configuracoes?${tipo}=${encodeURIComponent(mensagem)}${ancora ? `#${ancora}` : ""}`);
}

/** Só administradores alteram configurações. Devolve o cliente e a empresa do usuário. */
async function contexto() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: perfil } = await supabase
    .from("usuarios")
    .select("empresa_id, papel")
    .eq("id", user.id)
    .maybeSingle();
  if (!perfil || perfil.papel !== "admin") voltar("erro", "Só administradores podem alterar as configurações.");

  return { supabase, empresaId: perfil.empresa_id as string, usuarioId: user.id };
}

function texto(fd: FormData, campo: string, max = 120): string {
  return String(fd.get(campo) ?? "").trim().slice(0, max);
}

function inteiro(fd: FormData, campo: string): number {
  const n = Number(fd.get(campo));
  return Number.isFinite(n) ? Math.round(n) : NaN;
}

function marcado(fd: FormData, campo: string): boolean {
  return fd.get(campo) === "on";
}

function hora(fd: FormData, campo: string): string | null {
  const v = String(fd.get(campo) ?? "");
  return /^\d{2}:\d{2}$/.test(v) ? v : null;
}

/** "2026-10-20T12:00" (campo datetime-local, horário de São Paulo) → ISO com fuso. */
function dataHora(fd: FormData, campo: string): string | null {
  const v = String(fd.get(campo) ?? "");
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? `${v}:00-03:00` : null;
}

function concluir(mensagem: string, ancora: string): never {
  revalidatePath("/painel", "layout");
  revalidatePath("/agendar", "layout");
  voltar("ok", mensagem, ancora);
}

function erroDoBanco(msg: string, code: string | undefined, ancora: string): never {
  if (code === "23505") {
    if (msg.includes("slug_publico")) voltar("erro", "Esse endereço de link já está em uso. Escolha outro.", ancora);
    if (msg.includes("docas")) voltar("erro", "Já existe uma doca com esse nome nesta unidade.", ancora);
    voltar("erro", "Já existe um cadastro com esses dados.", ancora);
  }
  if (code?.startsWith("AD")) voltar("erro", msg, ancora);
  // Regras do banco com mensagem pronta (raise exception)
  if (code === "P0001") voltar("erro", msg.replace(/^Sem permissão: /, ""), ancora);
  if (code === "23514") voltar("erro", "Algum valor está fora do permitido. Confira os campos.", ancora);
  voltar("erro", "Não foi possível salvar. Tente de novo.", ancora);
}

// ---------------------------------------------------------------------
// Unidade: link público e regras
// ---------------------------------------------------------------------
export async function salvarUnidade(fd: FormData) {
  const { supabase } = await contexto();
  const id = texto(fd, "id", 40);
  const nome = texto(fd, "nome");
  const slug = texto(fd, "slug_publico", 60).toLowerCase();
  const antecedencia = inteiro(fd, "antecedencia_min_h");
  const limiteTxt = texto(fd, "limite_faltas", 4);
  const limite = limiteTxt === "" ? null : inteiro(fd, "limite_faltas");
  const diarioTxt = texto(fd, "limite_diario_fornecedor", 4);
  const diario = diarioTxt === "" ? null : inteiro(fd, "limite_diario_fornecedor");
  const tolerancia = inteiro(fd, "tolerancia_no_show_min");
  const espera = inteiro(fd, "limite_espera_min");
  const retencao = inteiro(fd, "retencao_meses");

  if (!nome) voltar("erro", "Informe o nome da unidade.", "unidade");
  if (!/^[a-z0-9-]{3,60}$/.test(slug))
    voltar("erro", "O endereço do link usa só letras minúsculas, números e hífen (3 a 60 caracteres).", "unidade");
  if (!(antecedencia >= 0 && antecedencia <= 720)) voltar("erro", "Antecedência deve ficar entre 0 e 720 horas.", "unidade");
  if (limite !== null && !(limite >= 1 && limite <= 50)) voltar("erro", "O limite de faltas deve ficar entre 1 e 50.", "unidade");
  if (diario !== null && !(diario >= 1 && diario <= 200))
    voltar("erro", "O limite por dia deve ficar entre 1 e 200 agendamentos.", "unidade");
  if (!(tolerancia >= 30 && tolerancia <= 1440)) voltar("erro", "Tolerância inválida.", "unidade");
  if (!(espera >= 30 && espera <= 1440)) voltar("erro", "Tempo de alerta de estadia inválido.", "unidade");
  if (!(retencao >= 1 && retencao <= 120)) voltar("erro", "Prazo de guarda inválido.", "unidade");

  const itens = [...new Set(texto(fd, "itens_conferencia", 2000).split(/\r?\n/).map((l) => l.trim().slice(0, 120)).filter(Boolean))];
  if (itens.length < 1 || itens.length > 15) voltar("erro", "Informe de 1 a 15 itens para a conferência de documentos.", "unidade");

  const { error } = await supabase
    .from("unidades")
    .update({
      conferencia_documental: marcado(fd, "conferencia_documental"),
      itens_conferencia: itens,
      nome,
      slug_publico: slug,
      antecedencia_min_h: antecedencia,
      limite_faltas: limite,
      limite_diario_fornecedor: diario,
      tolerancia_no_show_min: tolerancia,
      limite_espera_min: espera,
      foto_obrigatoria: marcado(fd, "foto_obrigatoria"),
      retencao_meses: retencao,
      aviso_privacidade: texto(fd, "aviso_privacidade", 600) || null,
      aprovacao_automatica: marcado(fd, "aprovacao_automatica"),
      aviso_chegada: texto(fd, "aviso_chegada", 300) || null,
      aviso_chegada_ativo: marcado(fd, "aviso_chegada_ativo") && !!texto(fd, "aviso_chegada", 300),
    })
    .eq("id", id);
  if (error) erroDoBanco(error.message, error.code, "unidade");

  concluir("Unidade salva.", "unidade");
}

// ---------------------------------------------------------------------
// Docas
// ---------------------------------------------------------------------
export async function criarDoca(fd: FormData) {
  const { supabase, empresaId } = await contexto();
  const nome = texto(fd, "nome", 60);
  const operacao = texto(fd, "operacao", 20);
  if (!nome) voltar("erro", "Informe o nome da doca.", "docas");
  if (!OPERACOES_DOCA.includes(operacao)) voltar("erro", "Operação inválida.", "docas");

  const { error } = await supabase
    .from("docas")
    .insert({ empresa_id: empresaId, unidade_id: texto(fd, "unidade_id", 40), nome, operacao });
  if (error) erroDoBanco(error.message, error.code, "docas");

  concluir(`${nome} criada. Ela já soma uma vaga por horário.`, "docas");
}

export async function criarDocasEmMassa(fd: FormData) {
  const { supabase, empresaId } = await contexto();
  const unidadeId = texto(fd, "unidade_id", 40);
  const quantidade = Number(fd.get("quantidade"));
  const operacao = texto(fd, "operacao", 20);

  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 200)
    voltar("erro", "Informe uma quantidade de docas entre 1 e 200.", "docas");
  if (!OPERACOES_DOCA.includes(operacao)) voltar("erro", "Operação inválida.", "docas");

  const { data: existentes, error: erroBusca } = await supabase
    .from("docas")
    .select("nome")
    .eq("unidade_id", unidadeId);
  if (erroBusca) erroDoBanco(erroBusca.message, erroBusca.code, "docas");

  const nomesExistentes = new Set((existentes ?? []).map((d) => d.nome.trim().toLowerCase()));
  const nomes: string[] = [];
  let numero = (existentes ?? []).length + 1;
  while (nomes.length < quantidade) {
    const nome = `Doca ${numero}`;
    numero += 1;
    if (!nomesExistentes.has(nome.toLowerCase())) nomes.push(nome);
  }

  const { error } = await supabase.from("docas").insert(
    nomes.map((nome) => ({ empresa_id: empresaId, unidade_id: unidadeId, nome, operacao })),
  );
  if (error) erroDoBanco(error.message, error.code, "docas");

  concluir(
    quantidade === 1
      ? `${nomes[0]} criada. Ela já soma uma vaga por horário.`
      : quantidade <= 10
        ? `${quantidade} docas criadas: ${nomes.join(", ")}. Elas já somam vagas por horário.`
        : `${quantidade} docas criadas, começando em ${nomes[0]} e terminando em ${nomes[nomes.length - 1]}. Elas já somam vagas por horário.`,
    "docas",
  );
}

export async function salvarDoca(fd: FormData) {
  const { supabase } = await contexto();
  const nome = texto(fd, "nome", 60);
  const operacao = texto(fd, "operacao", 20);
  if (!nome) voltar("erro", "Informe o nome da doca.", "docas");
  if (!OPERACOES_DOCA.includes(operacao)) voltar("erro", "Operação inválida.", "docas");

  const { error } = await supabase
    .from("docas")
    .update({ nome, operacao, ativa: marcado(fd, "ativa") })
    .eq("id", texto(fd, "id", 40));
  if (error) erroDoBanco(error.message, error.code, "docas");

  concluir(`${nome} salva.`, "docas");
}

// ---------------------------------------------------------------------
// Horário de agendamento e capacidade da unidade
// ---------------------------------------------------------------------

/** Campo de capacidade: vazio = automático (null); senão 0 a 200. */
function capacidade(fd: FormData, campo: string): number | null | "erro" {
  const v = String(fd.get(campo) ?? "").trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 200 ? n : "erro";
}

export async function salvarHorarioUnidade(fd: FormData) {
  const { supabase } = await contexto();
  const unidadeId = texto(fd, "unidade_id", 40);
  const intervalo = inteiro(fd, "intervalo_slot_min");
  if (!(intervalo >= 5 && intervalo <= 240)) voltar("erro", "Intervalo inválido.", "horario");

  const janelas: { dia_semana: number; hora_inicio: string; hora_fim: string; intervalo_slot_min: number }[] = [];
  for (let dia = 0; dia <= 6; dia++) {
    if (!marcado(fd, `dia_${dia}`)) continue;
    const inicio = hora(fd, `inicio_${dia}`);
    const fim = hora(fd, `fim_${dia}`);
    if (!inicio || !fim) voltar("erro", "Informe início e fim de cada dia marcado.", "horario");
    if (fim === inicio) voltar("erro", "Em cada turno, o fim precisa ser diferente do início.", "horario");
    janelas.push({ dia_semana: dia, hora_inicio: inicio, hora_fim: fim, intervalo_slot_min: intervalo });
    // 2º turno (opcional): pausa no meio do dia ou turno da noite
    const inicio2 = hora(fd, `inicio2_${dia}`);
    const fim2 = hora(fd, `fim2_${dia}`);
    if (inicio2 || fim2) {
      if (!inicio2 || !fim2) voltar("erro", "No 2º turno, informe o início e o fim (ou deixe os dois vazios).", "horario");
      if (fim2 === inicio2) voltar("erro", "Em cada turno, o fim precisa ser diferente do início.", "horario");
      janelas.push({ dia_semana: dia, hora_inicio: inicio2, hora_fim: fim2, intervalo_slot_min: intervalo });
    }
  }

  const descarga = capacidade(fd, "capacidade_descarga");
  const carga = capacidade(fd, "capacidade_carga");
  if (descarga === "erro" || carga === "erro")
    voltar("erro", "Caminhões ao mesmo tempo: deixe vazio (automático) ou use um número de 0 a 200.", "horario");

  const { error } = await supabase.rpc("salvar_janelas_unidade", { p_unidade: unidadeId, p_janelas: janelas });
  if (error) erroDoBanco(error.message, error.code, "horario");

  const { error: erroCap } = await supabase
    .from("unidades")
    .update({ capacidade_descarga: descarga, capacidade_carga: carga })
    .eq("id", unidadeId);
  if (erroCap) erroDoBanco(erroCap.message, erroCap.code, "horario");

  concluir(janelas.length ? "Horário e capacidade salvos." : "Nenhum dia marcado: o link não oferece horários.", "horario");
}

// ---------------------------------------------------------------------
// Tipos de carga
// ---------------------------------------------------------------------
function validarTipo(fd: FormData) {
  const nome = texto(fd, "nome", 60);
  const duracao = inteiro(fd, "duracao_min");
  const porPalete = Number(String(fd.get("minutos_por_palete") ?? "0").replace(",", ".") || 0);
  if (!nome) voltar("erro", "Informe o nome do tipo de carga.", "tipos");
  if (!(duracao >= 5 && duracao <= 720)) voltar("erro", "O tempo base deve ficar entre 5 e 720 minutos.", "tipos");
  if (!(porPalete >= 0 && porPalete <= 60)) voltar("erro", "Minutos por palete devem ficar entre 0 e 60.", "tipos");
  return { nome, duracao, porPalete: Math.round(porPalete * 10) / 10 };
}

export async function criarTipo(fd: FormData) {
  const { supabase, empresaId } = await contexto();
  const { nome, duracao, porPalete } = validarTipo(fd);
  const { error } = await supabase.from("tipos_carga").insert({
    empresa_id: empresaId,
    unidade_id: texto(fd, "unidade_id", 40),
    nome,
    duracao_min: duracao,
    minutos_por_palete: porPalete,
  });
  if (error) erroDoBanco(error.message, error.code, "tipos");
  concluir(`Tipo "${nome}" criado.`, "tipos");
}

export async function salvarTipo(fd: FormData) {
  const { supabase } = await contexto();
  const { nome, duracao, porPalete } = validarTipo(fd);
  const { error } = await supabase
    .from("tipos_carga")
    .update({ nome, duracao_min: duracao, minutos_por_palete: porPalete, ativo: marcado(fd, "ativo") })
    .eq("id", texto(fd, "id", 40));
  if (error) erroDoBanco(error.message, error.code, "tipos");
  concluir(`Tipo "${nome}" salvo.`, "tipos");
}

// ---------------------------------------------------------------------
// Bloqueios
// ---------------------------------------------------------------------
export async function criarBloqueio(fd: FormData) {
  const { supabase, empresaId } = await contexto();
  const inicio = dataHora(fd, "inicio");
  const fim = dataHora(fd, "fim");
  const docaId = texto(fd, "doca_id", 40) || null;
  if (!inicio || !fim) voltar("erro", "Informe início e fim do bloqueio.", "bloqueios");
  if (fim <= inicio) voltar("erro", "O fim do bloqueio precisa ser depois do início.", "bloqueios");

  const { error } = await supabase.from("bloqueios").insert({
    empresa_id: empresaId,
    unidade_id: texto(fd, "unidade_id", 40),
    doca_id: docaId,
    inicio,
    fim,
    motivo: texto(fd, "motivo", 120) || null,
  });
  if (error) erroDoBanco(error.message, error.code, "bloqueios");
  concluir(docaId ? "Bloqueio criado. A doca deixa de contar como vaga nesse período." : "Bloqueio criado. Esses horários saíram do link.", "bloqueios");
}

export async function excluirBloqueio(fd: FormData) {
  const { supabase } = await contexto();
  const { error } = await supabase.from("bloqueios").delete().eq("id", texto(fd, "id", 40));
  if (error) erroDoBanco(error.message, error.code, "bloqueios");
  concluir("Bloqueio removido.", "bloqueios");
}

// ---------------------------------------------------------------------
// Equipe
// ---------------------------------------------------------------------
const PAPEIS = ["admin", "planejador", "operador", "fiscal", "assistente", "portaria"];

export async function convidar(fd: FormData) {
  const { supabase, empresaId, usuarioId } = await contexto();
  const email = texto(fd, "email", 200).toLowerCase();
  const papel = texto(fd, "papel", 20);
  if (!/^\S+@\S+\.\S+$/.test(email)) voltar("erro", "Informe um e-mail válido.", "equipe");
  if (!PAPEIS.includes(papel)) voltar("erro", "Papel inválido.", "equipe");

  const { data: jaMembro } = await supabase.from("usuarios").select("id").eq("email", email).maybeSingle();
  if (jaMembro) voltar("erro", "Essa pessoa já faz parte da equipe.", "equipe");

  // Convite vencido para o mesmo e-mail sai da frente
  await supabase.from("convites").delete().eq("email", email).is("aceito_em", null).lt("expira_em", new Date().toISOString());

  const { error } = await supabase.from("convites").insert({ empresa_id: empresaId, email, papel, criado_por: usuarioId });
  if (error) {
    if (error.code === "23505") voltar("erro", "Já existe um convite pendente para esse e-mail. Copie o link abaixo.", "equipe");
    erroDoBanco(error.message, error.code, "equipe");
  }
  concluir(`Convite criado para ${email}. Copie o link e envie para a pessoa.`, "equipe");
}

export async function cancelarConvite(fd: FormData) {
  const { supabase } = await contexto();
  const { error } = await supabase.from("convites").delete().eq("id", texto(fd, "id", 40)).is("aceito_em", null);
  if (error) erroDoBanco(error.message, error.code, "equipe");
  concluir("Convite cancelado. O link deixou de funcionar.", "equipe");
}

export async function salvarMembro(fd: FormData) {
  const { supabase } = await contexto();
  const id = texto(fd, "id", 40);
  const papel = texto(fd, "papel", 20);
  if (!PAPEIS.includes(papel)) voltar("erro", "Papel inválido.", "equipe");

  const { data, error } = await supabase
    .from("usuarios")
    .update({ papel, ativo: marcado(fd, "ativo") })
    .eq("id", id)
    .select("nome");
  if (error) erroDoBanco(error.message, error.code, "equipe");
  if (!data?.length) voltar("erro", "Usuário não encontrado.", "equipe");
  concluir(`${data[0].nome} salvo.`, "equipe");
}

// ---------------------------------------------------------------------
// Motoristas cadastrados na portaria (documento, nome e foto)
// ---------------------------------------------------------------------
export async function salvarMotorista(fd: FormData) {
  const { supabase } = await contexto();
  const id = texto(fd, "id", 40);
  const nome = texto(fd, "nome");
  if (nome.length < 2) voltar("erro", "Informe o nome do motorista.", "motoristas");

  const { error } = await supabase.rpc("editar_motorista_portaria", { p_id: id, p_nome: nome });
  if (error) erroDoBanco(error.message, error.code, "motoristas");
  concluir(`Motorista ${nome} salvo.`, "motoristas");
}

export async function excluirMotorista(fd: FormData) {
  const { supabase } = await contexto();
  const id = texto(fd, "id", 40);
  const nome = texto(fd, "nome");

  const { error } = await supabase.rpc("excluir_motorista_portaria", { p_id: id });
  if (error) erroDoBanco(error.message, error.code, "motoristas");
  concluir(
    nome
      ? `Cadastro de ${nome} excluído. Na próxima apresentação, a portaria cadastra de novo.`
      : "Cadastro do motorista excluído.",
    "motoristas",
  );
}
