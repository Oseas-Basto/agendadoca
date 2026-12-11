import { NextResponse, type NextRequest } from "next/server";
import { EmailNaoConfiguradoError, enviarCodigoAcesso } from "@/lib/email";
import { exigirPapel } from "@/lib/papel";

/**
 * POST /api/email/teste — prova o envio de e-mail de ponta a ponta.
 * Somente admin. Corpo: { "email": "voce@empresa.com.br" }.
 * Envia o template real do código de acesso com o código de teste "123456"
 * (não vale para entrar — a geração e a validação do código ficam para a
 * Fase 2a). Exige RESEND_API_KEY configurada; sem ela, 501.
 */
export async function POST(req: NextRequest) {
  await exigirPapel(["admin"]);

  let corpo: unknown;
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ erro: "Corpo inválido: envie { \"email\": \"...\" }." }, { status: 400 });
  }
  const email = (corpo as { email?: unknown } | null)?.email;
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return NextResponse.json({ erro: "Informe um e-mail válido." }, { status: 400 });
  }

  try {
    const id = await enviarCodigoAcesso(email.trim(), "123456");
    return NextResponse.json({ ok: true, id, aviso: "E-mail de teste enviado com o código 123456 (não vale para entrar)." });
  } catch (e) {
    if (e instanceof EmailNaoConfiguradoError) {
      return NextResponse.json({ erro: e.message }, { status: 501 });
    }
    return NextResponse.json({ erro: e instanceof Error ? e.message : "Falha ao enviar o e-mail de teste." }, { status: 502 });
  }
}
