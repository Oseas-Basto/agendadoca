import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // /agendar e /f (link permanente do fornecedor) só renovam a sessão;
  // quem protege as páginas é o próprio portal e a validação do código.
  matcher: ["/painel/:path*", "/login", "/agendar/:path*", "/f/:path*", "/nota/:path*", "/cadastro", "/convite/:path*", "/nova-senha", "/acesso"],
};
