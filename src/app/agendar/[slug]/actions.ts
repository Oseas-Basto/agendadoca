"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function sairDoPortal(fd: FormData) {
  const slug = String(fd.get("slug") ?? "");
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect(/^[a-z0-9-]{3,60}$/.test(slug) ? `/agendar/${slug}/entrar` : "/");
}
