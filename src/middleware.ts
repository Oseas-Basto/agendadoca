import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // /agendar só renova a sessão do fornecedor; quem protege as páginas é o próprio portal.
  matcher: ["/painel/:path*", "/login", "/agendar/:path*", "/nota/:path*", "/cadastro", "/convite/:path*", "/nova-senha", "/acesso"],
};
