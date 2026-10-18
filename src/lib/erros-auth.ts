/** Mensagens do Supabase Auth em português, para quem usa o sistema. */
export function traduzirErroAuth(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar: abra o link que enviamos.";
  if (m.includes("already registered") || m.includes("already been registered"))
    return "Este e-mail já tem conta. Entre com ele ou use \"Esqueci minha senha\".";
  if (m.includes("should be different")) return "A nova senha precisa ser diferente da atual.";
  if (m.includes("password") && (m.includes("6") || m.includes("characters")))
    return "A senha precisa ter pelo menos 6 caracteres.";
  if (m.includes("rate limit") || m.includes("too many") || m.includes("security purposes"))
    return "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.";
  if (m.includes("invalid") && m.includes("email")) return "E-mail inválido.";
  if (m.includes("auth session missing") || m.includes("expired"))
    return "O link expirou ou já foi usado. Peça um novo.";
  if (m.includes("fetch")) return "Não foi possível falar com o servidor. Confira a internet e tente de novo.";
  return msg;
}

/** "Armazém São João Ltda" → "armazem-sao-joao-ltda" (endereço do link). */
export function sugerirSlug(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}
