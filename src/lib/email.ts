/**
 * Envio de e-mail com Resend (Fase 0 do acesso do fornecedor).
 *
 * SOMENTE SERVIDOR: este módulo lê RESEND_API_KEY (nunca no navegador) e
 * nunca deve ser importado por componente cliente ("use client") nem por
 * página. Quem envia pela rota de teste é `src/app/api/email/teste/route.ts`.
 *
 * Configuração (Vercel > Settings > Environment Variables):
 *   RESEND_API_KEY    — chave criada em resend.com/api-keys (plano gratuito:
 *                       3.000 e-mails/mês, 100/dia, sem cartão).
 *   RESEND_FROM_EMAIL — remetente. Sem domínio verificado, o Resend só deixa
 *                       enviar para o próprio e-mail da conta, a partir de
 *                       `onboarding@resend.dev` (padrão aqui). Para enviar
 *                       para qualquer fornecedor, verifique um domínio no
 *                       Resend e use um remetente dele, ex.:
 *                       `AgendaDoca <noreply@agendadoca.com.br>`.
 */
import { Resend } from "resend";

/** Remetente padrão para teste, sem domínio verificado. */
export const REMETENTE_PADRAO = "AgendaDoca <onboarding@resend.dev>";

export type EmailParaEnviar = {
  para: string;
  assunto: string;
  html: string;
  texto?: string;
};

/** Erro de configuração (sem chave): a rota de teste vira 501. */
export class EmailNaoConfiguradoError extends Error {
  constructor() {
    super("Envio de e-mail não configurado: cadastre RESEND_API_KEY nas variáveis de ambiente.");
    this.name = "EmailNaoConfiguradoError";
  }
}

function remetente(): string {
  return process.env.RESEND_FROM_EMAIL?.trim() || REMETENTE_PADRAO;
}

/**
 * Envia um e-mail pela API do Resend. O cliente é criado aqui dentro (e não
 * no topo do módulo) para não exigir a chave em build nem em importação.
 * Nunca registra a chave em log.
 */
export async function enviarEmail({ para, assunto, html, texto }: EmailParaEnviar): Promise<string> {
  const chave = process.env.RESEND_API_KEY?.trim();
  if (!chave) throw new EmailNaoConfiguradoError();
  const resend = new Resend(chave);
  const { data, error } = await resend.emails.send({
    from: remetente(),
    to: para,
    subject: assunto,
    html,
    text: texto,
  });
  if (error) {
    // Mensagem do Resend (ex.: "só pode enviar para o próprio e-mail sem
    // domínio verificado") — útil para quem testa, sem expor segredo.
    throw new Error(`Falha ao enviar e-mail: ${error.message}`);
  }
  if (!data?.id) throw new Error("Resend não devolveu o id do e-mail enviado.");
  return data.id;
}

/**
 * Template do e-mail de código de acesso (texto e HTML).
 * O código vale até 23:59 (America/Sao_Paulo) do dia da emissão e pode
 * ser reutilizado nos acessos daquele dia — decisão de Oséas em
 * 12/12/2026, para o fornecedor ter tempo suficiente de usar.
 */
export function emailCodigoAcesso(
  codigo: string,
  validadeTexto = "até o fim do dia de hoje (23:59)",
): { assunto: string; html: string; texto: string } {
  const assunto = `Seu código de acesso ao AgendaDoca: ${codigo}`;
  const texto =
    `Seu código de acesso ao AgendaDoca é ${codigo}.\n\n` +
    `Ele vale ${validadeTexto} e pode ser usado quantas vezes você precisar entrar hoje. ` +
    `Digite o código no link que você recebeu para entrar.\n\n` +
    `Se não foi você que pediu esse código, ignore este e-mail.`;
  const html = [
    `<p>Seu código de acesso ao AgendaDoca é:</p>`,
    `<p style="font-size: 28px; font-weight: bold; letter-spacing: 4px;">${codigo}</p>`,
    `<p>Ele vale ${validadeTexto} e pode ser usado quantas vezes você precisar entrar hoje. ` +
      `Digite o código no link que você recebeu para entrar.</p>`,
    `<p style="color: #666;">Se não foi você que pediu esse código, ignore este e-mail.</p>`,
  ].join("\n");
  return { assunto, html, texto };
}

/**
 * Envia o código de acesso por e-mail, com o template acima. A geração e
 * a validação do código vivem em `src/lib/acesso-fornecedor.ts` e nas
 * ações de `src/app/f/[token]/`.
 */
export async function enviarCodigoAcesso(
  para: string,
  codigo: string,
  validadeTexto = "até o fim do dia de hoje (23:59)",
): Promise<string> {
  const { assunto, html, texto } = emailCodigoAcesso(codigo, validadeTexto);
  return enviarEmail({ para, assunto, html, texto });
}
