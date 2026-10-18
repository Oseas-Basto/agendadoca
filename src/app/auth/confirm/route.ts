import { NextResponse, type NextRequest } from "next/server";
import { comErroDeLink, destinoSeguro } from "@/lib/destino";
import { createClient } from "@/lib/supabase/server";

const TIPOS = ["recovery", "signup", "invite", "magiclink", "email_change", "email"] as const;
type TipoOtp = (typeof TIPOS)[number];

/**
 * Alternativa ao /auth/callback que funciona mesmo quando o link é aberto em outro aparelho
 * (ex.: pediu a senha no PC e abriu o e-mail no celular). Para usar, troque no Supabase o link
 * do modelo de e-mail por:
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=/nova-senha
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const tipoBruto = url.searchParams.get("type");
  const tipo = TIPOS.includes(tipoBruto as TipoOtp) ? (tipoBruto as TipoOtp) : null;
  let destino = destinoSeguro(url.searchParams.get("next"), url.origin);

  if (tokenHash && tipo) {
    const supabase = await createClient();
    // Sai de qualquer conta aberta neste navegador antes, para nunca trocar a senha da pessoa errada
    await supabase.auth.signOut();
    const { error } = await supabase.auth.verifyOtp({ type: tipo, token_hash: tokenHash });
    if (error) destino = comErroDeLink(destino);
  } else {
    destino = comErroDeLink(destino);
  }
  return NextResponse.redirect(new URL(destino, url.origin));
}
