import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { CampoFoto } from "@/components/CampoFoto";
import { registrarEntrada } from "@/app/painel/actions";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";

type Props = { searchParams: Promise<{ erro?: string }> };

export const metadata = { title: "Check-in sem agendamento · AgendaDoca" };

const TIPOS = [
  ["veiculo_sem_agendamento", "Veículo sem agendamento", "Caminhão ou utilitário de carga que chegou sem agendar"],
  ["outra_entrega", "Entregador / outra entrega", "Correio, motoboy, prestador de serviço, material de escritório…"],
  ["visitante", "Visitante", "Pessoa que vem a pé ou de carro para uma reunião, visita ou serviço"],
] as const;

export default async function NovaEntrada({ searchParams }: Props) {
  const { erro } = await searchParams;
  await exigirPapel(["portaria", "admin"]);
  const supabase = await createClient();
  // Sugestões: setores já usados nas entradas (a portaria pode digitar qualquer outro)
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [{ data }, { data: perfil }, { data: unidade }] = await Promise.all([
    supabase.from("entradas").select("setor").order("entrada_em", { ascending: false }).limit(300),
    supabase.from("usuarios").select("empresa_id").eq("id", user?.id ?? "").maybeSingle(),
    supabase.from("unidades").select("foto_obrigatoria, aviso_privacidade").order("criado_em").limit(1).maybeSingle(),
  ]);
  const sugestoes = Array.from(
    new Set(["Recebimento", "Expedição", "Administrativo", "Manutenção", ...((data ?? []) as { setor: string }[]).map((e) => e.setor)]),
  ).sort((x, y) => x.localeCompare(y, "pt-BR"));

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 p-4 sm:p-8">
      <Link href="/painel/portaria" className="self-start text-sm text-apagado underline underline-offset-2">
        ← Portaria
      </Link>
      <h1 className="text-3xl font-bold tracking-tight">Check-in sem agendamento</h1>

      <AvisoErro mensagem={erro} />

        <form action={registrarEntrada} className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">O que chegou?</legend>
            {TIPOS.map(([valor, titulo, dica], i) => (
              <label
                key={valor}
                className="flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border border-[#BCC9D4] bg-white px-4 py-3 has-[:checked]:border-2 has-[:checked]:border-marca has-[:checked]:bg-marca-claro"
              >
                <input type="radio" name="tipo" value={valor} defaultChecked={i === 0} className="h-5 w-5 accent-marca" />
                <span className="flex flex-col">
                  <span className="font-semibold">{titulo}</span>
                  <span className="text-sm text-apagado">{dica}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <label className="rotulo">
            Setor de destino *
            <input
              name="setor"
              required
              minLength={2}
              maxLength={60}
              list="sugestoes-setor"
              autoComplete="off"
              placeholder="Ex.: Manutenção, TI, Almoxarifado"
              className="campo"
            />
            <datalist id="sugestoes-setor">
              {sugestoes.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="rotulo">
              Placa
              <input name="placa" maxLength={8} autoComplete="off" placeholder="ABC1D23" className="campo font-mono uppercase" />
              <span className="text-xs font-normal text-apagado">Obrigatória para veículo sem agendamento.</span>
            </label>
            <label className="rotulo">
              Nome da pessoa *
              <input name="pessoa_nome" required maxLength={120} autoComplete="off" className="campo" />
            </label>
            <label className="rotulo">
              Empresa / remetente
              <input name="empresa_origem" maxLength={120} autoComplete="off" placeholder="Ex.: Correios" className="campo" />
            </label>
            <label className="rotulo">
              Nota fiscal
              <input name="nota_fiscal" maxLength={60} autoComplete="off" className="campo font-mono" />
            </label>
          </div>

          <label className="rotulo">
            Observação
            <input name="observacao" maxLength={300} autoComplete="off" className="campo" />
          </label>

          <CampoFoto
            name="foto"
            empresaId={(perfil?.empresa_id as string | undefined) ?? ""}
            rotulo="Foto da pessoa"
            obrigatoria={(unidade?.foto_obrigatoria as boolean | undefined) ?? true}
          />

          {unidade?.aviso_privacidade && (
            <p className="rounded-lg bg-chao px-4 py-3 text-xs text-apagado">
              <b>Aviso de privacidade (leia para a pessoa, se pedir):</b> {unidade.aviso_privacidade as string}
            </p>
          )}

          <BotaoEnviar classe="btn min-h-14 w-full bg-marca text-lg text-white" pendente="Registrando…">
            ✓ Registrar entrada
          </BotaoEnviar>
        </form>
    </main>
  );
}
