"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  buscarLinkAtivo,
  criarSessaoFornecedor,
  ESPERA_REENVIO_SEG,
  expiracaoCodigo,
  garantirContaFornecedor,
  gerarCodigo,
  hashCodigo,
  hashesIguais,
  ipDaRequisicao,
  mascararEmail,
  MAX_CODIGOS_POR_HORA,
  MAX_TENTATIVAS_CODIGO,
  registrarAcesso,
  slugDoPortal,
  type LinkAtivo,
} from "@/lib/acesso-fornecedor";
import { enviarCodigoAcesso } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";

export type EstadoEnvio = { erro?: string; enviadoPara?: string };
export type EstadoValidacao = { erro?: string };

/** Mesma mensagem para link desconhecido, revogado ou fornecedor sem acesso: não vaza informação. */
const ERRO_LINK = "Este link não está mais válido. Peça um novo link ao armazém.";
const ERRO_CONFIG = "O acesso por código ainda não está configurado neste sistema. Fale com o armazém.";

function tokenDoFormulario(fd: FormData): string {
  return String(fd.get("token") ?? "").trim();
}

/** Link válido e pronto para receber código (fornecedor ativo e com e-mail de acesso). */
async function linkPronto(token: string): Promise<{ admin: NonNullable<ReturnType<typeof createAdminClient>>; link: LinkAtivo } | { erro: string }> {
  const admin = createAdminClient();
  if (!admin) return { erro: ERRO_CONFIG };
  const link = await buscarLinkAtivo(admin, token);
  if (!link || !link.fornecedorAtivo || !link.emailAcesso) return { erro: ERRO_LINK };
  return { admin, link };
}

/**
 * Envia um código novo para o e-mail cadastrado do fornecedor.
 * Limites: 5 códigos por hora por link/e-mail e espera mínima entre
 * pedidos. Pedir um código novo invalida o anterior.
 */
export async function enviarCodigo(_anterior: EstadoEnvio, fd: FormData): Promise<EstadoEnvio> {
  const pronto = await linkPronto(tokenDoFormulario(fd));
  if ("erro" in pronto) return { erro: pronto.erro };
  const { admin, link } = pronto;
  const ip = ipDaRequisicao(await headers());

  const umaHoraAtras = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data: recentes } = await admin
    .from("fornecedor_codigos")
    .select("criado_em")
    .eq("link_id", link.linkId)
    .gte("criado_em", umaHoraAtras)
    .order("criado_em", { ascending: false });
  const pedidos = recentes ?? [];
  if (pedidos.length >= MAX_CODIGOS_POR_HORA) {
    return { erro: "Você já pediu vários códigos na última hora. Aguarde um pouco e tente de novo." };
  }
  const ultimo = pedidos[0]?.criado_em as string | undefined;
  if (ultimo && Date.now() - new Date(ultimo).getTime() < ESPERA_REENVIO_SEG * 1000) {
    return { erro: "Um código acabou de ser enviado. Aguarde um minuto para pedir outro." };
  }

  // Só o código mais novo vale.
  await admin
    .from("fornecedor_codigos")
    .update({ invalidado_em: new Date().toISOString() })
    .eq("link_id", link.linkId)
    .is("invalidado_em", null);

  const codigo = gerarCodigo();
  const { data: linha, error: erroInsert } = await admin
    .from("fornecedor_codigos")
    .insert({ link_id: link.linkId, codigo_hash: hashCodigo(link.linkId, codigo), expira_em: expiracaoCodigo() })
    .select("id")
    .single();
  if (erroInsert || !linha) {
    return { erro: "Não foi possível gerar o código agora. Tente de novo em alguns minutos." };
  }

  try {
    await enviarCodigoAcesso(link.emailAcesso as string, codigo);
  } catch (e) {
    // Sem entrega, o código não pode ficar valendo nem contar no limite:
    // apaga a linha para o fornecedor poder pedir de novo na hora.
    await admin.from("fornecedor_codigos").delete().eq("id", linha.id);
    await registrarAcesso(admin, {
      linkId: link.linkId,
      fornecedorId: link.fornecedorId,
      empresaId: link.empresaId,
      evento: "envio_falhou",
      detalhe: e instanceof Error ? e.message.slice(0, 300) : "falha desconhecida no envio",
      ip,
    });
    return {
      erro: "Não foi possível enviar o código agora. Confira com o armazém se o e-mail cadastrado está certo e tente de novo.",
    };
  }

  await registrarAcesso(admin, {
    linkId: link.linkId,
    fornecedorId: link.fornecedorId,
    empresaId: link.empresaId,
    evento: "codigo_solicitado",
    ip,
  });
  return { enviadoPara: mascararEmail(link.emailAcesso as string) };
}

/**
 * Confere o código digitado e, se estiver certo, entra no portal do
 * fornecedor daquela fábrica. O código NÃO é consumido: vale até 23:59
 * do dia da emissão e pode ser reutilizado nos acessos daquele dia.
 * Cinco erros bloqueiam o código; aí é preciso pedir um novo.
 */
export async function validarCodigo(_anterior: EstadoValidacao, fd: FormData): Promise<EstadoValidacao> {
  const pronto = await linkPronto(tokenDoFormulario(fd));
  if ("erro" in pronto) return { erro: pronto.erro };
  const { admin, link } = pronto;
  const ip = ipDaRequisicao(await headers());
  const codigo = String(fd.get("codigo") ?? "").replace(/\D/g, "");
  if (codigo.length !== 6) return { erro: "Digite o código de 6 números que chegou no seu e-mail." };

  const auditoria = { linkId: link.linkId, fornecedorId: link.fornecedorId, empresaId: link.empresaId, ip };

  const { data: atual } = await admin
    .from("fornecedor_codigos")
    .select("id, codigo_hash, expira_em, tentativas")
    .eq("link_id", link.linkId)
    .is("invalidado_em", null)
    .order("criado_em", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!atual) {
    return { erro: "Nenhum código válido no momento. Toque em “Enviar código” para receber um." };
  }
  if (new Date(atual.expira_em as string).getTime() <= Date.now()) {
    await registrarAcesso(admin, { ...auditoria, evento: "codigo_invalido", detalhe: "código expirado" });
    return { erro: "Este código já venceu — ele valia até o fim do dia em que foi enviado. Peça um novo." };
  }
  if ((atual.tentativas as number) >= MAX_TENTATIVAS_CODIGO) {
    return { erro: "Este código foi bloqueado por muitas tentativas erradas. Peça um novo." };
  }

  if (!hashesIguais(hashCodigo(link.linkId, codigo), atual.codigo_hash as string)) {
    const tentativas = (atual.tentativas as number) + 1;
    const bloqueou = tentativas >= MAX_TENTATIVAS_CODIGO;
    await admin
      .from("fornecedor_codigos")
      .update({ tentativas, ...(bloqueou ? { invalidado_em: new Date().toISOString() } : {}) })
      .eq("id", atual.id);
    await registrarAcesso(admin, {
      ...auditoria,
      evento: "codigo_invalido",
      detalhe: bloqueou ? "código bloqueado após 5 erros" : `tentativa errada ${tentativas} de ${MAX_TENTATIVAS_CODIGO}`,
    });
    if (bloqueou) return { erro: "Código incorreto e as tentativas acabaram: este código foi bloqueado. Peça um novo." };
    const restam = MAX_TENTATIVAS_CODIGO - tentativas;
    return {
      erro: `Código incorreto. Confira os números e tente de novo (${restam} ${restam === 1 ? "tentativa restante" : "tentativas restantes"}).`,
    };
  }

  const conta = await garantirContaFornecedor(admin, {
    email: link.emailAcesso as string,
    fornecedorId: link.fornecedorId,
    empresaId: link.empresaId,
    fornecedorNome: link.fornecedorNome,
  });
  if (!conta.ok) {
    await registrarAcesso(admin, { ...auditoria, evento: "login_falha", detalhe: conta.erro.slice(0, 300) });
    return { erro: conta.erro };
  }

  const sessao = await criarSessaoFornecedor(admin, link.emailAcesso as string);
  if (!sessao.ok) {
    await registrarAcesso(admin, { ...auditoria, evento: "login_falha", detalhe: "falha ao criar a sessão" });
    return { erro: sessao.erro };
  }

  await registrarAcesso(admin, { ...auditoria, evento: "login_sucesso" });
  const slug = await slugDoPortal(admin, link.empresaId);
  redirect(slug ? `/agendar/${slug}` : "/acesso");
}
