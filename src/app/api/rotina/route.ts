import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_URL } from "@/lib/supabase/env";

/**
 * Rotina diária (chamada pelo agendador da Vercel ou por qualquer cron com o segredo):
 *  1. roda a rotina do banco para todas as empresas (não comparecimento, pedidos vencidos, estadia, LGPD);
 *  2. apaga do armazenamento as fotos e arquivos que o banco marcou para apagar.
 * Precisa de SUPABASE_SERVICE_ROLE_KEY e CRON_SECRET nas variáveis de ambiente do servidor (nunca no navegador).
 */
export async function GET(req: NextRequest) {
  const segredo = process.env.CRON_SECRET?.trim();
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!segredo || !chave) return NextResponse.json({ erro: "Rotina não configurada." }, { status: 501 });
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (token !== segredo) {
    return NextResponse.json({ erro: "Não autorizado." }, { status: 401 });
  }

  const admin = createClient(SUPABASE_URL, chave, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: feitos, error: erroRotina } = await admin.rpc("rodar_rotina");
  // Fotos enviadas e nunca usadas (formulário abandonado) entram na fila depois de 24 h
  await admin.rpc("enfileirar_fotos_orfas");

  let apagados = 0;
  for (let rodada = 0; rodada < 10; rodada++) {
    const { data: fila } = await admin.from("arquivos_apagar").select("id, empresa_id, bucket, path").order("id").limit(500);
    if (!fila?.length) break;
    const porBucket = new Map<string, { ids: number[]; paths: string[] }>();
    for (const f of fila as { id: number; empresa_id: string; bucket: string; path: string }[]) {
      // Segurança extra: só apaga arquivo dentro da pasta da empresa dona do registro
      if (!f.path.startsWith(`${f.empresa_id}/`) || f.path.includes("..")) continue;
      const g = porBucket.get(f.bucket) ?? { ids: [], paths: [] };
      g.ids.push(f.id);
      g.paths.push(f.path);
      porBucket.set(f.bucket, g);
    }
    for (const [bucket, g] of porBucket) {
      const { error } = await admin.storage.from(bucket).remove(g.paths);
      if (error) continue; // tenta de novo na próxima execução
      await admin.from("arquivos_apagar").delete().in("id", g.ids);
      apagados += g.paths.length;
    }
    if (fila.length < 500) break;
  }

  return NextResponse.json({ ok: !erroRotina, rotina: feitos ?? 0, arquivos_apagados: apagados });
}
