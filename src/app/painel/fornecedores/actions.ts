"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { gerarTokenLink, hashToken, registrarAcesso } from "@/lib/acesso-fornecedor";
import { cnpjValido } from "@/lib/cnpj";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

function voltar(tipo: "ok" | "erro", msg: string): never {
  redirect(`/painel/fornecedores?${tipo}=${encodeURIComponent(msg)}`);
}

function texto(fd: FormData, campo: string, max = 120) {
  return String(fd.get(campo) ?? "").trim().slice(0, max);
}

/**
 * Quem pode mexer em fornecedores: admin (todos da empresa) e planejador
 * (só os dele — o banco confere de novo nas policies da migration 0033).
 */
async function contexto() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: perfil } = await supabase
    .from("usuarios")
    .select("empresa_id, papel, ativo")
    .eq("id", user.id)
    .maybeSingle();
  if (!perfil?.ativo || (perfil.papel !== "admin" && perfil.papel !== "planejador")) {
    voltar("erro", "Só administradores e planejadores cadastram fornecedores.");
  }
  return {
    supabase,
    empresaId: perfil.empresa_id as string,
    usuarioId: user.id,
    papel: perfil.papel as "admin" | "planejador",
  };
}

/** Convites, remoção de acesso e desbloqueio por faltas continuam só do admin. */
async function contextoAdmin() {
  const ctx = await contexto();
  if (ctx.papel !== "admin") voltar("erro", "Só administradores fazem isso.");
  return ctx;
}

function erroBanco(error: { message: string; code?: string }): never {
  if (error.code === "23505") voltar("erro", "Já existe um fornecedor com esse CNPJ.");
  if (error.code === "23514") voltar("erro", "Confira os dados: o CNPJ precisa ter 14 números.");
  if (error.message.includes("row-level security")) voltar("erro", "O planejador escolhido não é um planejador ativo da sua empresa.");
  voltar("erro", "Não foi possível salvar. Tente de novo.");
}

/** Campos de cadastro (razão social, endereço, CEP, telefone): vazio vira null. */
function dadosCadastro(fd: FormData) {
  const opcional = (campo: string, max: number) => texto(fd, campo, max) || null;
  return {
    razao_social: opcional("razao_social", 160),
    telefone: opcional("telefone", 30),
    logradouro: opcional("logradouro", 160),
    numero: opcional("numero", 20),
    complemento: opcional("complemento", 80),
    bairro: opcional("bairro", 80),
    cidade: opcional("cidade", 80),
    uf: (opcional("uf", 2) ?? "").toUpperCase() || null,
    cep: opcional("cep", 10),
    contato_nome: opcional("contato_nome", 120),
    contato_email: emailContato(fd),
  };
}

/** E-mail do contato do fornecedor: é para ele que vai o código do link permanente. Vazio vira null. */
function emailContato(fd: FormData): string | null {
  const email = texto(fd, "contato_email", 200).toLowerCase();
  if (!email) return null;
  if (!/^\S+@\S+\.\S+$/.test(email)) voltar("erro", "Informe um e-mail do contato válido, ou deixe o campo vazio.");
  return email;
}

export async function criarFornecedor(fd: FormData) {
  const { supabase, empresaId, usuarioId, papel } = await contexto();
  const nome = texto(fd, "nome");
  const cnpj = texto(fd, "cnpj", 20).replace(/\D/g, "");
  // Planejador cadastra para si mesmo: o responsável é sempre ele, sem
  // depender do que vier do formulário. Admin escolhe no seletor.
  const planejador = papel === "planejador" ? usuarioId : texto(fd, "planejador_id", 40) || null;
  if (nome.length < 2) voltar("erro", "Informe o nome do fornecedor.");
  if (!cnpjValido(cnpj)) voltar("erro", "CNPJ inválido. Confira os números.");

  // Link automático no cadastro: havendo e-mail do contato, o link
  // permanente já nasce gerado para ele (sem enviar e-mail — quem envia
  // é a pessoa, copiando o link). Sem e-mail do contato, nenhum link.
  // A coluna email_acesso (que não aparece mais na tela) guarda o mesmo
  // e-mail, pois é ela que o acesso pelo link consulta.
  const dados = dadosCadastro(fd);
  let acesso = dados.contato_email;
  let gerarLink = acesso !== null;
  let avisoLink = "";
  if (acesso) {
    const { data: daEquipe } = await supabase.from("usuarios").select("id").eq("email", acesso).maybeSingle();
    if (daEquipe) {
      // E-mail da equipe não pode receber código de fornecedor: cadastra
      // sem link e sem gravar esse e-mail como o do código.
      avisoLink = " O link não foi gerado porque o e-mail do contato é de alguém da equipe.";
      gerarLink = false;
      acesso = null;
    }
  }

  const { data: criado, error } = await supabase
    .from("fornecedores")
    .insert({ empresa_id: empresaId, nome, cnpj, planejador_id: planejador, email_acesso: acesso, ...dados })
    .select("id")
    .single();
  if (error || !criado) erroBanco(error ?? { message: "sem retorno" });

  let linkGerado = false;
  if (gerarLink && acesso) {
    const resultado = await criarLinkPermanente({
      empresaId,
      fornecedorId: criado.id as string,
      usuarioId,
      papel,
      email: acesso,
    });
    linkGerado = "caminho" in resultado;
    if (!linkGerado) avisoLink = " Não consegui gerar o link agora — gere na edição do fornecedor.";
  }

  revalidatePath("/painel", "layout");
  if (linkGerado) {
    // Abre direto na edição, onde o link já aparece visível para copiar.
    redirect(
      `/painel/fornecedores?ok=${encodeURIComponent(
        `${nome} cadastrado e link permanente já gerado para ${acesso}. Copie o link abaixo e envie ao fornecedor — nenhum e-mail foi enviado automaticamente.`,
      )}&editar=${criado.id}#fornecedor-${criado.id}`,
    );
  }
  voltar(
    "ok",
    `${nome} cadastrado${papel === "planejador" ? " e já é seu" : ""}.${
      avisoLink || " Sem e-mail do contato, nenhum link foi gerado."
    }`,
  );
}

export async function salvarFornecedor(fd: FormData) {
  const { supabase, empresaId, usuarioId, papel } = await contexto();
  // A edição não mostra mais o campo Nome (o nome fica no topo do
  // cartão e o campo virou o CNPJ, somente leitura): o nome atual é
  // preservado como está, vindo do cadastro/busca pelo CNPJ.
  let buscaAtual = supabase
    .from("fornecedores")
    .select("nome")
    .eq("id", texto(fd, "id", 40))
    .eq("empresa_id", empresaId);
  if (papel === "planejador") buscaAtual = buscaAtual.eq("planejador_id", usuarioId);
  const { data: atual } = await buscaAtual.maybeSingle();
  if (!atual) voltar("erro", "Fornecedor não encontrado.");
  const nome = atual.nome as string;
  const dados = dadosCadastro(fd);
  // O código do link vai para o e-mail do contato: ao salvar com um
  // e-mail do contato, ele manda e a coluna email_acesso (fora da tela)
  // é sincronizada — inclusive em fornecedor antigo com outro e-mail
  // gravado nela. Contato vazio ou de alguém da equipe não mexe no
  // e-mail do código já vinculado, para não quebrar um link ativo.
  let sincronizarAcesso = false;
  let avisoAcesso = "";
  if (dados.contato_email) {
    const { data: daEquipe } = await supabase
      .from("usuarios")
      .select("id")
      .eq("email", dados.contato_email)
      .maybeSingle();
    if (daEquipe) {
      avisoAcesso =
        " Atenção: o e-mail do contato é de alguém da equipe, então o código do link continua indo para o e-mail já vinculado.";
    } else {
      sincronizarAcesso = true;
    }
  }
  // Planejador só salva fornecedor dele e não troca o responsável
  // (planejador_id nem entra no update); admin salva qualquer um da
  // empresa e pode trocar o responsável no seletor.
  let consulta = supabase
    .from("fornecedores")
    .update({
      ...(papel === "admin" ? { planejador_id: texto(fd, "planejador_id", 40) || null } : {}),
      ativo: fd.get("ativo") === "on",
      ...(sincronizarAcesso ? { email_acesso: dados.contato_email } : {}),
      ...dados,
    })
    .eq("id", texto(fd, "id", 40))
    .eq("empresa_id", empresaId);
  if (papel === "planejador") consulta = consulta.eq("planejador_id", usuarioId);
  const { data: salvos, error } = await consulta.select("id");
  if (error) erroBanco(error);
  if (!salvos?.length) voltar("erro", "Fornecedor não encontrado.");
  revalidatePath("/painel", "layout");
  voltar("ok", `${nome} salvo.${avisoAcesso}`);
}

export type EstadoLink = { erro?: string; caminho?: string };

/**
 * Gera o link permanente de acesso do fornecedor (admin, ou o planejador
 * responsável por ele). Um link
 * ativo por fornecedor: gerar um novo revoga o anterior na hora. O token
 * puro fica guardado (migration 0032) para o link ficar sempre visível
 * e copiável na tela de Fornecedores — o link sozinho não entra, o
 * fornecedor ainda precisa do código enviado ao e-mail do contato.
 */
export async function gerarLinkFornecedor(_anterior: EstadoLink, fd: FormData): Promise<EstadoLink> {
  const { supabase, empresaId, usuarioId, papel } = await contexto();
  const fornecedorId = texto(fd, "fornecedor_id", 40);

  let consulta = supabase
    .from("fornecedores")
    .select("id, nome, contato_email")
    .eq("id", fornecedorId)
    .eq("empresa_id", empresaId);
  if (papel === "planejador") consulta = consulta.eq("planejador_id", usuarioId);
  const { data: fornecedor } = await consulta.maybeSingle();
  if (!fornecedor) return { erro: "Fornecedor não encontrado." };

  const email = (fornecedor.contato_email as string | null)?.trim().toLowerCase();
  if (!email) {
    return { erro: "Falta o e-mail do contato: cadastre no campo acima e salve antes de gerar o link." };
  }
  const { data: daEquipe } = await supabase.from("usuarios").select("id").eq("email", email).maybeSingle();
  if (daEquipe) return { erro: "Esse e-mail do contato é de alguém da equipe. Use outro e-mail para o fornecedor." };

  // Garante que o código do link novo vá para o e-mail do contato,
  // mesmo em fornecedor antigo com outro e-mail gravado por baixo.
  let sincronizar = supabase
    .from("fornecedores")
    .update({ email_acesso: email })
    .eq("id", fornecedorId)
    .eq("empresa_id", empresaId);
  if (papel === "planejador") sincronizar = sincronizar.eq("planejador_id", usuarioId);
  const { data: sincronizados, error: erroSincronizar } = await sincronizar.select("id");
  if (erroSincronizar || !sincronizados?.length) {
    return { erro: "Não foi possível gerar o link agora. Tente de novo." };
  }

  const resultado = await criarLinkPermanente({ empresaId, fornecedorId, usuarioId, papel, email });
  if ("caminho" in resultado) revalidatePath("/painel/fornecedores");
  return resultado;
}

/**
 * Cria o link permanente (revogando o ativo anterior, se houver) e
 * registra o evento. Usado pelo botão "Gerar link" e pelo cadastro de
 * fornecedor, que já gera o link quando há e-mail. Quem chama confere
 * antes que a pessoa pode mexer nesse fornecedor e que o e-mail não é
 * da equipe.
 */
async function criarLinkPermanente({
  empresaId,
  fornecedorId,
  usuarioId,
  papel,
  email,
}: {
  empresaId: string;
  fornecedorId: string;
  usuarioId: string;
  papel: "admin" | "planejador";
  email: string;
}): Promise<EstadoLink> {
  const admin = createAdminClient();
  if (!admin) return { erro: "Falta configurar SUPABASE_SERVICE_ROLE_KEY no servidor para gerar o link." };

  const agora = new Date().toISOString();
  await admin
    .from("fornecedor_links")
    .update({ revogado_em: agora, revogado_por: usuarioId })
    .eq("fornecedor_id", fornecedorId)
    .eq("empresa_id", empresaId)
    .is("revogado_em", null);

  const token = gerarTokenLink();
  const { data: link, error } = await admin
    .from("fornecedor_links")
    .insert({
      fornecedor_id: fornecedorId,
      empresa_id: empresaId,
      token_hash: hashToken(token),
      token,
      criado_por: usuarioId,
    })
    .select("id")
    .single();
  if (error || !link) return { erro: "Não foi possível gerar o link agora. Tente de novo." };

  await registrarAcesso(admin, {
    linkId: link.id as string,
    fornecedorId,
    empresaId,
    evento: "link_gerado",
    detalhe: `gerado pelo ${papel === "admin" ? "admin" : "planejador responsável"} para ${email}`,
  });
  return { caminho: `/f/${token}` };
}

/**
 * Revoga o link permanente ativo do fornecedor (admin, ou o planejador
 * responsável por ele). O histórico fica.
 */
export async function revogarLinkFornecedor(fd: FormData) {
  const { supabase, empresaId, usuarioId, papel } = await contexto();
  const fornecedorId = texto(fd, "fornecedor_id", 40);
  // A tabela de links é só do servidor: antes de revogar, conferir que o
  // fornecedor é da empresa e, sendo planejador, que é dele.
  let consulta = supabase
    .from("fornecedores")
    .select("id")
    .eq("id", fornecedorId)
    .eq("empresa_id", empresaId);
  if (papel === "planejador") consulta = consulta.eq("planejador_id", usuarioId);
  const { data: fornecedor } = await consulta.maybeSingle();
  if (!fornecedor) voltar("erro", "Fornecedor não encontrado.");
  const admin = createAdminClient();
  if (!admin) voltar("erro", "Falta configurar SUPABASE_SERVICE_ROLE_KEY no servidor para revogar o link.");

  const { data: revogados, error } = await admin
    .from("fornecedor_links")
    .update({ revogado_em: new Date().toISOString(), revogado_por: usuarioId })
    .eq("fornecedor_id", fornecedorId)
    .eq("empresa_id", empresaId)
    .is("revogado_em", null)
    .select("id");
  if (error) voltar("erro", "Não foi possível revogar o link. Tente de novo.");
  if (!revogados?.length) voltar("erro", "Este fornecedor não tem link ativo para revogar.");

  await registrarAcesso(admin, {
    linkId: revogados[0].id as string,
    fornecedorId,
    empresaId,
    evento: "link_revogado",
    detalhe: `revogado pelo ${papel === "admin" ? "admin" : "planejador responsável"}`,
  });
  revalidatePath("/painel/fornecedores");
  voltar("ok", "Link revogado. O fornecedor não entra mais por ele; gere um novo quando quiser liberar de novo.");
}

export async function convidarUsuarioFornecedor(fd: FormData) {
  const { supabase, empresaId, usuarioId } = await contextoAdmin();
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
  const { supabase } = await contextoAdmin();
  await supabase.from("convites").delete().eq("id", texto(fd, "id", 40)).is("aceito_em", null);
  revalidatePath("/painel/fornecedores");
  voltar("ok", "Convite cancelado.");
}

export async function removerUsuarioFornecedor(fd: FormData) {
  const { supabase } = await contextoAdmin();
  const { error } = await supabase.rpc("remover_usuario_fornecedor", { p_usuario: texto(fd, "id", 40) });
  if (error) voltar("erro", "Não foi possível remover o acesso.");
  revalidatePath("/painel/fornecedores");
  voltar("ok", "Acesso removido. Essa pessoa não entra mais no link de agendamento.");
}

export async function desbloquearFornecedor(fd: FormData) {
  const { supabase } = await contextoAdmin();
  const { error } = await supabase.rpc("desbloquear_fornecedor", { p_fornecedor: texto(fd, "id", 40) });
  if (error) voltar("erro", "Não foi possível desbloquear.");
  revalidatePath("/painel/fornecedores");
  voltar("ok", "Fornecedor desbloqueado e faltas zeradas.");
}

export type EstadoConvitePlanejador = { erro?: string; token?: string; email?: string };

/**
 * Convida um planejador direto da edição do fornecedor (só admin), sem
 * sair da página: cria o convite de equipe com papel "planejador" e, ao
 * aceitar, a pessoa já fica vinculada como responsável deste fornecedor
 * (migration 0032). Retorna o token para mostrar o link de copiar.
 */
export async function convidarPlanejador(
  _anterior: EstadoConvitePlanejador,
  fd: FormData,
): Promise<EstadoConvitePlanejador> {
  const { supabase, empresaId, usuarioId } = await contextoAdmin();
  const email = texto(fd, "email", 200).toLowerCase();
  const fornecedorId = texto(fd, "fornecedor_id", 40);
  if (!/^\S+@\S+\.\S+$/.test(email)) return { erro: "Informe um e-mail válido para o planejador." };

  const { data: fornecedor } = await supabase
    .from("fornecedores")
    .select("id, nome, planejador_id")
    .eq("id", fornecedorId)
    .eq("empresa_id", empresaId)
    .maybeSingle();
  if (!fornecedor) return { erro: "Fornecedor não encontrado." };
  if (fornecedor.planejador_id) {
    return { erro: `${fornecedor.nome} já tem planejador responsável. Troque no seletor acima, se precisar.` };
  }

  const { data: jaMembro } = await supabase.from("usuarios").select("id").eq("email", email).maybeSingle();
  if (jaMembro) {
    return { erro: "Essa pessoa já faz parte da equipe. Selecione ela no campo Planejador responsável acima e salve." };
  }

  // Convite vencido para o mesmo e-mail sai da frente
  await supabase.from("convites").delete().eq("email", email).is("aceito_em", null).lt("expira_em", new Date().toISOString());

  const { data: convite, error } = await supabase
    .from("convites")
    .insert({
      empresa_id: empresaId,
      email,
      papel: "planejador",
      criado_por: usuarioId,
      planejador_de_fornecedor_id: fornecedorId,
    })
    .select("token")
    .single();
  if (error || !convite) {
    if (error?.code === "23505") return { erro: "Já existe um convite pendente para esse e-mail." };
    return { erro: "Não foi possível criar o convite. Tente de novo." };
  }
  revalidatePath("/painel/fornecedores");
  return { token: convite.token as string, email };
}


export type DadosCnpj = {
  nome: string;
  razaoSocial: string;
  email: string;
  telefone: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  situacao: string;
};

/** "EMPRESA DE TESTE LTDA" → "Empresa de Teste LTDA" (a Receita vem em caixa alta). */
function titulo(valor: unknown): string {
  const texto = String(valor ?? "").trim();
  if (!texto || texto !== texto.toUpperCase()) return texto;
  const manter = new Set(["LTDA", "SA", "S/A", "EIRELI", "ME", "EPP", "MEI", "UF"]);
  const minusculas = new Set(["de", "da", "do", "das", "dos", "e", "em"]);
  return texto
    .toLowerCase()
    .split(/\s+/)
    .map((p, i) => {
      const maiuscula = p.toUpperCase();
      if (manter.has(maiuscula)) return maiuscula;
      if (i > 0 && minusculas.has(p)) return p;
      return p.charAt(0).toUpperCase() + p.slice(1);
    })
    .join(" ");
}

function formatarCep(valor: unknown): string {
  const d = String(valor ?? "").replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

function formatarTelefone(valor: unknown): string {
  const d = String(valor ?? "").replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return String(valor ?? "").trim();
}

async function buscarJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const resposta = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(8000),
      // CNPJ muda pouco: cache de 1 dia poupa a API pública.
      next: { revalidate: 86400 },
    });
    if (!resposta.ok) return null;
    return (await resposta.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Consulta pública do CNPJ (base da Receita) para preencher o cadastro
 * de fornecedor. Roda no servidor, só para admin/planejador logado, e
 * devolve null em qualquer falha — o cadastro nunca trava por isso.
 * Fonte principal: BrasilAPI; reserva: ReceitaWS.
 */
export async function consultarCnpj(cnpjBruto: string): Promise<DadosCnpj | null> {
  await contexto();
  const cnpj = String(cnpjBruto ?? "").replace(/\D/g, "");
  if (!cnpjValido(cnpj)) return null;

  const brasilApi = await buscarJson(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
  if (brasilApi?.razao_social) {
    const razaoSocial = titulo(brasilApi.razao_social);
    const fantasia = titulo(brasilApi.nome_fantasia);
    const tipoLogradouro = titulo(brasilApi.descricao_tipo_de_logradouro);
    const logradouro = titulo(brasilApi.logradouro);
    return {
      nome: fantasia || razaoSocial,
      razaoSocial,
      email: String(brasilApi.email ?? "").trim().toLowerCase(),
      telefone: formatarTelefone(brasilApi.ddd_telefone_1),
      logradouro: [tipoLogradouro, logradouro].filter(Boolean).join(" "),
      numero: String(brasilApi.numero ?? "").trim(),
      complemento: titulo(brasilApi.complemento),
      bairro: titulo(brasilApi.bairro),
      cidade: titulo(brasilApi.municipio),
      uf: String(brasilApi.uf ?? "").trim().toUpperCase(),
      cep: formatarCep(brasilApi.cep),
      situacao: titulo(brasilApi.descricao_situacao_cadastral) || "Sem informação",
    };
  }

  const receitaWs = await buscarJson(`https://receitaws.com.br/v1/cnpj/${cnpj}`);
  if (receitaWs?.nome && receitaWs.status !== "ERROR") {
    const razaoSocial = titulo(receitaWs.nome);
    const fantasia = titulo(receitaWs.fantasia);
    return {
      nome: fantasia || razaoSocial,
      razaoSocial,
      email: String(receitaWs.email ?? "").trim().toLowerCase(),
      telefone: formatarTelefone(receitaWs.telefone),
      logradouro: titulo(receitaWs.logradouro),
      numero: String(receitaWs.numero ?? "").trim(),
      complemento: titulo(receitaWs.complemento),
      bairro: titulo(receitaWs.bairro),
      cidade: titulo(receitaWs.municipio),
      uf: String(receitaWs.uf ?? "").trim().toUpperCase(),
      cep: formatarCep(receitaWs.cep),
      situacao: titulo(receitaWs.situacao) || "Sem informação",
    };
  }

  return null;
}
