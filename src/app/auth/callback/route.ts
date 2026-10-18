import { NextResponse, type NextRequest } from "next/server";
import { comErroDeLink, destinoSeguro } from "@/lib/destino";
import { createClient } from "@/lib/supabase/server";

/**
 * Destino dos links de e-mail do Supabase (confirmação de conta e nova senha):
 * troca o código pela sessão e segue. Se o link não valer (expirado, já usado ou aberto
 * em outro navegador), avisa a tela de destino com ?erro=link.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  let destino = destinoSeguro(url.searchParams.get("next"), url.origin);

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) destino = comErroDeLink(destino);
  }
  return NextResponse.redirect(new URL(destino, url.origin));
}
