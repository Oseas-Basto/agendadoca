import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Baixa o arquivo de uma nota fiscal. A segurança por linha decide quem enxerga a nota
 * (equipe do armazém ou o fornecedor dono); o link gerado vale por 2 minutos.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Nota não encontrada.", { status: 404 });

  const supabase = await createClient();
  const { data: nota } = await supabase
    .from("notas_fiscais")
    .select("arquivo_path, arquivo_nome")
    .eq("id", id)
    .maybeSingle();
  if (!nota?.arquivo_path) return new NextResponse("Nota não encontrada.", { status: 404 });

  const { data, error } = await supabase.storage
    .from("notas-fiscais")
    .createSignedUrl(nota.arquivo_path as string, 120, { download: (nota.arquivo_nome as string | null) ?? true });
  if (error || !data) return new NextResponse("Não foi possível gerar o download.", { status: 500 });

  return NextResponse.redirect(data.signedUrl);
}
