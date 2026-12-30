import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { hora } from "@/lib/datas";
import { veiculosEmEstadia } from "@/lib/estadia";
import type { Papel } from "@/lib/papel";
import { haTempo } from "@/lib/patio";
import { createClient } from "@/lib/supabase/server";
import { duracaoTexto } from "@/lib/tipos";
import { sair } from "./actions";
import { MenuLateral } from "./MenuLateral";

export default async function PainelLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: perfil } = await supabase
    .from("usuarios")
    .select("nome, papel, ativo, empresas(nome)")
    .eq("id", user.id)
    .maybeSingle();

  // Sem acesso ao painel (sem empresa, desativado, fornecedor): a página /acesso explica e resolve.
  // Barreira central do painel: nenhuma página /painel/* depende de lembrar de
  // checar papel/ativo — quem não é da equipe ativa cai aqui, antes de qualquer tela.
  if (!perfil || !perfil.ativo) redirect("/acesso");
  const papel = perfil.papel as Papel;

  // Rotina automática (não comparecimento, pedidos vencidos, estadia). O banco roda no máximo a cada 5 min
  // por empresa; se o pg_cron estiver ligado no Supabase, ela também roda sozinha a cada 10 min.
  await supabase.rpc("rodar_rotina");

  const alertaEstadia = papel === "admin" || papel === "operador" || papel === "planejador";
  const veOcorrencias = papel === "admin" || papel === "planejador";
  const trabalhaNoRecebimento = papel === "admin" || papel === "operador" || papel === "fiscal" || papel === "assistente";
  const decideAntecipada = papel === "admin" || papel === "operador" || papel === "fiscal";
  const [{ count: pendentes }, { count: semLiberacao }, estadia, { count: ocorrencias }, { data: resumoRec }, { count: antecipadas }] =
    await Promise.all([
    supabase.from("agendamentos").select("id", { count: "exact", head: true }).eq("status", "solicitado"),
    // Caminhões que fizeram check-in sem o agendamento aprovado: o operador precisa liberar
    supabase
      .from("agendamentos")
      .select("id", { count: "exact", head: true })
      .eq("status", "chegou")
      .eq("precisa_liberacao", true),
    alertaEstadia ? veiculosEmEstadia(supabase, papel !== "planejador") : Promise.resolve(null),
    // Ocorrências concluídas que o planejador ainda precisa repassar ao fornecedor
    veOcorrencias
      ? supabase.from("ocorrencias").select("id", { count: "exact", head: true }).eq("status", "pendente")
      : Promise.resolve({ count: 0 }),
    // Quantas cargas esperam ação no recebimento (conferência de documentos, protocolo)
    trabalhaNoRecebimento || papel === "planejador" ? supabase.rpc("resumo_recebimento") : Promise.resolve({ data: null }),
    // Chegadas antecipadas aguardando a decisão do recebimento
    decideAntecipada
      ? supabase.from("chegadas_antecipadas").select("id", { count: "exact", head: true }).eq("status", "aguardando")
      : Promise.resolve({ count: 0 }),
  ]);
  const rec = (Array.isArray(resumoRec) ? resumoRec[0] : resumoRec) as
    | { docs: number; pendencias: number; na_doca: number; pos: number }
    | null
    | undefined;
  // Contadores do menu: documentos são do fiscal; o armazém só vê o veículo
  // depois da liberação, então o Recebimento conta o pós-conferência (e as
  // chegadas antecipadas a decidir, que continuam nessa tela).
  const contadorFiscal = rec && (papel === "admin" || papel === "fiscal") ? rec.docs + rec.pendencias : 0;
  const contadorRecebimento = (rec ? rec.pos : 0) + (antecipadas ?? 0);
  const pendenciasDocs = rec?.pendencias ?? 0;
  const avisarOperador = (papel === "admin" || papel === "operador") && (semLiberacao ?? 0) > 0;

  const empresa = (perfil.empresas as unknown as { nome: string } | null)?.nome;

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <nav
        aria-label="Menu principal"
        className="flex flex-col gap-3 fundo-marca px-3 py-3 text-chao print:hidden md:sticky md:top-0 md:h-screen md:w-[250px] md:shrink-0 md:gap-6 md:overflow-y-auto md:px-4 md:py-6"
      >
        <div className="flex items-center justify-between gap-2 px-1 md:px-2">
          <div className="flex items-center gap-2.5">
            <Logo classe="border border-white/30 bg-white/15" />
            <span className="text-lg font-bold tracking-tight">AgendaDoca</span>
          </div>
          {/* No celular, Sair fica no topo */}
          <form action={sair} className="md:hidden">
            <button type="submit" className="min-h-10 rounded-lg border border-white/40 px-3 text-sm font-semibold text-chao">
              Sair
            </button>
          </form>
        </div>
        <MenuLateral
          pendentes={pendentes ?? 0}
          ocorrencias={ocorrencias ?? 0}
          recebimento={contadorRecebimento}
          fiscal={contadorFiscal}
          papel={papel}
        />
        <div className="mt-auto hidden flex-col gap-3 border-t border-white/20 px-2 pt-4 text-sm text-[#BFDBFE] md:flex">
          <span className="[overflow-wrap:anywhere]">
            {perfil.nome}
            {empresa ? ` · ${empresa}` : ""}
          </span>
          <form action={sair}>
            <button
              type="submit"
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/40 px-4 font-semibold text-chao hover:bg-white/10"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <path d="M16 17l5-5-5-5" />
                <path d="M21 12H9" />
              </svg>
              Sair
            </button>
          </form>
        </div>
      </nav>
      <div className="min-w-0 flex-1">
        {decideAntecipada && (antecipadas ?? 0) > 0 && (
          <Link
            href="/painel/recebimento"
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 bg-amber-400 print:hidden px-4 py-3 font-semibold text-amber-950 hover:bg-amber-300 sm:px-8"
          >
            <span>
              ⏰ {antecipadas} {antecipadas === 1 ? "veículo chegou antecipado" : "veículos chegaram antecipados"} e{" "}
              {antecipadas === 1 ? "aguarda" : "aguardam"} a decisão do recebimento: encaixar na agenda de hoje ou recusar.
            </span>
            <span className="underline underline-offset-2">Decidir</span>
          </Link>
        )}
        {avisarOperador && (
          <Link
            href="/painel/agenda"
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 bg-amber-400 print:hidden px-4 py-3 font-semibold text-amber-950 hover:bg-amber-300 sm:px-8"
          >
            <span>
              ⚠ {semLiberacao} {semLiberacao === 1 ? "caminhão chegou" : "caminhões chegaram"} sem o agendamento aprovado e{" "}
              {semLiberacao === 1 ? "aguarda" : "aguardam"} sua liberação.
            </span>
            <span className="underline underline-offset-2">Ver e liberar</span>
          </Link>
        )}
        {pendenciasDocs > 0 && (papel === "planejador" || papel === "fiscal") && (
          <Link
            href={papel === "planejador" ? "/painel/agendamentos" : "/painel/fiscal"}
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 bg-red-100 px-4 py-3 font-semibold text-red-950 hover:bg-red-200 print:hidden sm:px-8"
          >
            <span>
              📄 {pendenciasDocs} {pendenciasDocs === 1 ? "carga está parada" : "cargas estão paradas"} no pátio por pendência de
              documentos. {papel === "planejador" ? "Peça o ajuste ao fornecedor ou ao fiscal." : "Confira de novo depois do ajuste."}
            </span>
            <span className="underline underline-offset-2">Ver quais</span>
          </Link>
        )}
        {estadia && estadia.lista.length > 0 && (
          <details className="group bg-red-700 text-white print:hidden" role="alert">
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 font-semibold sm:px-8">
              <span>
                ⏱ {estadia.lista.length} {estadia.lista.length === 1 ? "veículo passou" : "veículos passaram"} de{" "}
                {duracaoTexto(estadia.limiteMin)} desde a chegada e {estadia.lista.length === 1 ? "pode" : "podem"} gerar custo de
                estadia.
              </span>
              <span className="text-sm underline underline-offset-2 group-open:hidden">Ver quais</span>
            </summary>
            <ul className="flex flex-col gap-1 px-4 pb-3 text-sm sm:px-8">
              {estadia.lista.map((v) => (
                <li key={`${v.tipo}-${v.id}`} className="flex flex-wrap gap-x-2">
                  <span className="font-mono font-semibold">{v.placa ?? "—"}</span>
                  <span>· {v.quem}</span>
                  <span className="text-red-100">
                    · chegou às {hora(v.chegou_em)} ({haTempo(v.chegou_em)}){v.tipo === "entrada" ? " · sem agendamento" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {children}
      </div>
    </div>
  );
}
