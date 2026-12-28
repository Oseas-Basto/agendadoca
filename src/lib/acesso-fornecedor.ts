/**
 * Acesso do fornecedor por link permanente + código por e-mail (fase 2a
 * do desenho de 10/12/2026; decisões de Oséas em 12/12/2026).
 *
 * SOMENTE SERVIDOR: usa a service role (ignora o RLS) e nunca deve ser
 * importado por componente cliente. As tabelas `fornecedor_links`,
 * `fornecedor_codigos` e `acessos_fornecedor` (migration 0026) só são
 * acessadas daqui e das ações que chamam daqui — o navegador nunca vê
 * hash de token nem de código.
 *
 * Regras decididas:
 *  - link permanente por fornecedor×fábrica, sem renovação; gerar um novo
 *    revoga o anterior; só o admin gera/revoga;
 *  - código próprio de 6 dígitos, enviado via Resend, guardado só como
 *    hash, válido até 23:59 (America/Sao_Paulo) do dia da emissão e
 *    reutilizável nos acessos daquele dia (não são mais 10 minutos nem
 *    uso único — decisões de 12/12/2026);
 *  - no máximo 5 tentativas erradas por código (aí ele é bloqueado e o
 *    fornecedor pede um novo) e 5 códigos por hora por e-mail (o limite
 *    é aplicado por link, que é 1:1 com o e-mail cadastrado);
 *  - o login com senha (convite) continua existindo como alternativa.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hojeISO, limitesDoDia } from "./datas";
import { createClient } from "./supabase/server";

export const MAX_TENTATIVAS_CODIGO = 5;
export const MAX_CODIGOS_POR_HORA = 5;
/** Espera mínima entre pedidos de código do mesmo link (anti-spam). */
export const ESPERA_REENVIO_SEG = 60;

function sha256(texto: string): string {
  return createHash("sha256").update(texto).digest("hex");
}

/** Token do link permanente: 64 caracteres hexadecimais aleatórios. */
export function gerarTokenLink(): string {
  return randomBytes(32).toString("hex");
}

export function hashToken(token: string): string {
  return sha256(token.trim());
}

/** Código de 6 dígitos (com zeros à esquerda). */
export function gerarCodigo(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Hash do código amarrado ao link: o mesmo código em links diferentes gera hashes diferentes. */
export function hashCodigo(linkId: string, codigo: string): string {
  return sha256(`${linkId}:${codigo}`);
}

export function hashesIguais(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Fim do dia de hoje em São Paulo (23:59:59), em ISO — validade do código. */
export function expiracaoCodigo(): string {
  const { ate } = limitesDoDia(hojeISO());
  return new Date(new Date(ate).getTime() - 1000).toISOString();
}

/** "contato@fornecedor.com.br" → "c•••@fornecedor.com.br" */
export function mascararEmail(email: string): string {
  const [local, dominio] = email.split("@");
  if (!dominio) return "•••";
  const inicio = local.length > 1 ? local[0] : "";
  return `${inicio}•••@${dominio}`;
}

export type LinkAtivo = {
  linkId: string;
  fornecedorId: string;
  empresaId: string;
  fornecedorNome: string;
  fornecedorAtivo: boolean;
  emailAcesso: string | null;
  empresaNome: string;
};

/**
 * Link ativo (não revogado) pelo token puro, com os dados do fornecedor e
 * da fábrica. Devolve null para token desconhecido ou revogado — quem
 * chama mostra a mesma mensagem nos dois casos, sem vazar informação.
 */
export async function buscarLinkAtivo(admin: SupabaseClient, token: string): Promise<LinkAtivo | null> {
  if (!token || token.length > 200) return null;
  // Consultas simples, sem embed: o projeto já teve embed ambíguo no
  // PostgREST (transportadoras, PR #2) e aqui não vale o risco.
  const { data: link } = await admin
    .from("fornecedor_links")
    .select("id, fornecedor_id, empresa_id")
    .eq("token_hash", hashToken(token))
    .is("revogado_em", null)
    .maybeSingle();
  if (!link) return null;

  const [{ data: forn }, { data: emp }] = await Promise.all([
    admin.from("fornecedores").select("nome, ativo, email_acesso").eq("id", link.fornecedor_id).maybeSingle(),
    admin.from("empresas").select("nome").eq("id", link.empresa_id).maybeSingle(),
  ]);
  if (!forn || !emp) return null;

  return {
    linkId: link.id as string,
    fornecedorId: link.fornecedor_id as string,
    empresaId: link.empresa_id as string,
    fornecedorNome: forn.nome as string,
    fornecedorAtivo: forn.ativo as boolean,
    emailAcesso: (forn.email_acesso as string | null)?.trim().toLowerCase() || null,
    empresaNome: emp.nome as string,
  };
}

export type EventoAcesso =
  | "link_gerado"
  | "link_revogado"
  | "codigo_solicitado"
  | "codigo_invalido"
  | "envio_falhou"
  | "login_sucesso"
  | "login_falha";

/** Auditoria simples do acesso. Melhor esforço: nunca derruba o fluxo. */
export async function registrarAcesso(
  admin: SupabaseClient,
  dados: {
    linkId?: string | null;
    fornecedorId?: string | null;
    empresaId?: string | null;
    evento: EventoAcesso;
    detalhe?: string;
    ip?: string | null;
  },
): Promise<void> {
  try {
    await admin.from("acessos_fornecedor").insert({
      link_id: dados.linkId ?? null,
      fornecedor_id: dados.fornecedorId ?? null,
      empresa_id: dados.empresaId ?? null,
      evento: dados.evento,
      detalhe: dados.detalhe ?? null,
      ip: dados.ip ?? null,
    });
  } catch {
    // Auditoria é registro, não pode bloquear a entrada do fornecedor.
  }
}

/** IP de quem chamou (atrás do proxy da Vercel), para a auditoria. */
export function ipDaRequisicao(cabecalhos: Headers): string | null {
  const encaminhado = cabecalhos.get("x-forwarded-for");
  if (encaminhado) return encaminhado.split(",")[0].trim() || null;
  return cabecalhos.get("x-real-ip");
}

type ResultadoConta = { ok: true; usuarioId: string } | { ok: false; erro: string };

/**
 * Garante a conta Auth do e-mail de acesso e o vínculo em
 * `usuarios_fornecedor` para este fornecedor/fábrica.
 *
 * O modelo atual é 1:1 (uma conta = um fornecedor de uma fábrica), então:
 *  - e-mail de alguém da equipe do armazém → recusa (mesma regra do convite);
 *  - conta já ligada a outro fornecedor/fábrica → recusa sem tocar em nada
 *    (o multi-fábrica é fase futura; nada de sequestrar vínculo alheio);
 *  - conta existente sem vínculo (ex.: criada por convite e ainda não
 *    aceita, ou removida) → cria o vínculo;
 *  - conta inexistente → cria já confirmada, sem senha (a senha continua
 *    podendo ser criada depois pelo fluxo de recuperar senha).
 */
export async function garantirContaFornecedor(
  admin: SupabaseClient,
  dados: { email: string; fornecedorId: string; empresaId: string; fornecedorNome: string },
): Promise<ResultadoConta> {
  const email = dados.email.trim().toLowerCase();

  const { data: daEquipe } = await admin.from("usuarios").select("id").eq("email", email).maybeSingle();
  if (daEquipe) {
    return { ok: false, erro: "Este e-mail é de alguém da equipe do armazém. Peça ao armazém para cadastrar outro e-mail de contato." };
  }

  const usuarioId = await acharOuCriarUsuarioAuth(admin, email);
  if (!usuarioId) {
    return { ok: false, erro: "Não foi possível preparar o seu acesso agora. Tente de novo em alguns minutos." };
  }

  // A conta pode ser da equipe mesmo com outro e-mail cadastrado em
  // `usuarios` (ex.: trocou o e-mail do login): confere também pelo id.
  const { data: equipePeloId } = await admin.from("usuarios").select("id").eq("id", usuarioId).maybeSingle();
  if (equipePeloId) {
    return { ok: false, erro: "Este e-mail é de alguém da equipe do armazém. Peça ao armazém para cadastrar outro e-mail de contato." };
  }

  const { data: vinculo } = await admin
    .from("usuarios_fornecedor")
    .select("fornecedor_id, empresa_id")
    .eq("id", usuarioId)
    .maybeSingle();

  if (vinculo) {
    if (vinculo.fornecedor_id === dados.fornecedorId && vinculo.empresa_id === dados.empresaId) {
      return { ok: true, usuarioId };
    }
    return {
      ok: false,
      erro: "Este e-mail já está ligado a outro fornecedor. Peça ao armazém para cadastrar um e-mail de contato só para a sua empresa.",
    };
  }

  const { error } = await admin.from("usuarios_fornecedor").insert({
    id: usuarioId,
    fornecedor_id: dados.fornecedorId,
    empresa_id: dados.empresaId,
    nome: dados.fornecedorNome,
    email,
  });
  if (error) {
    return { ok: false, erro: "Não foi possível preparar o seu acesso agora. Tente de novo em alguns minutos." };
  }
  return { ok: true, usuarioId };
}

/** Conta Auth pelo e-mail: cria se não existir; se já existir, localiza. */
async function acharOuCriarUsuarioAuth(admin: SupabaseClient, email: string): Promise<string | null> {
  const { data: criado, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { origem: "link_codigo_fornecedor" },
  });
  if (criado?.user) return criado.user.id;
  if (!error) return null;

  // Provavelmente a conta já existe (convite antigo, acesso com senha):
  // procura pelo e-mail na lista de usuários.
  for (let pagina = 1; pagina <= 20; pagina++) {
    const { data, error: erroLista } = await admin.auth.admin.listUsers({ page: pagina, perPage: 1000 });
    if (erroLista || !data?.users?.length) return null;
    const achado = data.users.find((u) => u.email?.toLowerCase() === email);
    if (achado) return achado.id;
    if (data.users.length < 1000) return null;
  }
  return null;
}

/**
 * Cria a sessão do fornecedor neste navegador, sem afrouxar o RLS:
 * o servidor gera um magic link pela Admin API (sem enviar e-mail) e
 * troca o token por uma sessão de verdade com `verifyOtp` no cliente
 * SSR, que grava os cookies de sessão. A partir daí o portal e as
 * policies enxergam o fornecedor como ele mesmo (`auth.uid()`), igual
 * ao login com senha. A service role nunca vai para o navegador.
 */
export async function criarSessaoFornecedor(
  admin: SupabaseClient,
  email: string,
): Promise<{ ok: true } | { ok: false; erro: string }> {
  const { data, error } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: email.trim().toLowerCase(),
  });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash) {
    return { ok: false, erro: "Não foi possível concluir a sua entrada agora. Tente de novo." };
  }

  const supabase = await createClient();
  const { error: erroSessao } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: tokenHash });
  if (erroSessao) {
    return { ok: false, erro: "Não foi possível concluir a sua entrada agora. Tente de novo." };
  }
  return { ok: true };
}

/** Slug do portal da fábrica (primeira unidade), para onde o fornecedor entra. */
export async function slugDoPortal(admin: SupabaseClient, empresaId: string): Promise<string | null> {
  const { data } = await admin
    .from("unidades")
    .select("slug_publico")
    .eq("empresa_id", empresaId)
    .order("criado_em")
    .limit(1)
    .maybeSingle();
  return (data?.slug_publico as string | undefined) ?? null;
}
