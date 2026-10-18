import { redirect } from "next/navigation";
import { inicioDoPapel, meuPapel } from "@/lib/papel";

export default async function Painel() {
  redirect(inicioDoPapel(await meuPapel()));
}
