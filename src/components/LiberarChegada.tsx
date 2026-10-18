import { liberarChegada } from "@/app/painel/actions";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { BotaoStatus } from "@/components/BotaoStatus";

/** Caminhão que fez check-in sem o agendamento aprovado: o operador libera ou cancela. */
export function LiberarChegada({ id, origem }: { id: string; origem: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
      <p className="text-sm font-semibold text-amber-950">Chegou sem o agendamento aprovado. Libere para chamar à doca.</p>
      <form action={liberarChegada}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="origem" value={origem} />
        <BotaoEnviar classe="btn-marca min-h-11 w-full" pendente="Liberando…">
          Liberar entrada
        </BotaoEnviar>
      </form>
      <BotaoStatus
        id={id}
        status="cancelado"
        rotulo="Não liberar (cancelar)"
        origem={origem}
        classe="btn min-h-11 w-full border border-red-700 bg-white text-red-800 hover:bg-red-50"
      />
    </div>
  );
}
