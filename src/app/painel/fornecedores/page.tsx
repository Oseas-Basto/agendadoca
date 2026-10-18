import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { exigirPapel } from "@/lib/papel";
import { createClient } from "@/lib/supabase/server";
import { CopiarConvite } from "../configuracoes/CopiarConvite";
import {
  cancelarConviteFornecedor,
  convidarUsuarioFornecedor,
  criarFornecedor,
  desbloquearFornecedor,
  removerUsuarioFornecedor,
  salvarFornecedor,
} from "./actions";

type Props = { searchParams: Promise<{ ok?: string; erro?: string }> };

type Fornecedor = {
  id: string;
  nome: string;
  cnpj: string;
  planejador_id: string | null;
  ativo: boolean;
  faltas: number;
  bloqueado: boolean;
};
type Planejador = { id: string; nome: string };
type UsuarioForn = { id: string; fornecedor_id: string; nome: string; email: string };
type Convite = { id: string; email: string; token: string; expira_em: string; fornecedor_id: string };

export const metadata = { title: "Fornecedores · AgendaDoca" };

function cnpjFormatado(c: string) {
  return c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}

function SelectPlanejador({ planejadores, valor }: { planejadores: Planejador[]; valor?: string | null }) {
  return (
    <select name="planejador_id" defaultValue={valor ?? ""} className="campo">
      <option value="">Sem planejador</option>
      {planejadores.map((p) => (
        <option key={p.id} value={p.id}>
          {p.nome}
        </option>
      ))}
    </select>
  );
}

export default async function Fornecedores({ searchParams }: Props) {
  const { ok, erro } = await searchParams;
  await exigirPapel(["admin"]);
  const supabase = await createClient();

  const [{ data: fornData }, { data: planData }, { data: usuData }, { data: convData }, { data: empresa }] = await Promise.all([
    supabase.from("fornecedores").select("id, nome, cnpj, planejador_id, ativo, faltas, bloqueado").order("nome"),
    supabase.from("usuarios").select("id, nome").eq("papel", "planejador").eq("ativo", true).order("nome"),
    supabase.from("usuarios_fornecedor").select("id, fornecedor_id, nome, email").order("nome"),
    supabase
      .from("convites")
      .select("id, email, token, expira_em, fornecedor_id")
      .not("fornecedor_id", "is", null)
      .is("aceito_em", null)
      .gt("expira_em", new Date().toISOString()),
    supabase.from("empresas").select("nome").maybeSingle(),
  ]);
  const fornecedores = (fornData ?? []) as Fornecedor[];
  const planejadores = (planData ?? []) as Planejador[];
  const usuarios = (usuData ?? []) as UsuarioForn[];
  const convites = (convData ?? []) as Convite[];
  const nomeEmpresa = (empresa?.nome as string | undefined) ?? "o armazém";

  return (
    <main className="flex max-w-4xl flex-col gap-6 p-4 sm:p-8">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-apagado">Quem pode agendar entregas e retiradas</span>
        <h1 className="text-3xl font-bold tracking-tight">Fornecedores</h1>
        <p className="text-sm text-apagado">
          Cadastre o fornecedor, escolha o planejador responsável (ele agenda por esse fornecedor) e convide o usuário do
          fornecedor para acessar o link de agendamento.
        </p>
      </div>

      {ok && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
          {ok}
        </p>
      )}
      <AvisoErro mensagem={erro} />

      {planejadores.length === 0 && (
        <p className="rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-950">
          Nenhum planejador cadastrado ainda. Convide em Configurações → Equipe com o papel “Planejador de materiais”.
        </p>
      )}

      <form action={criarFornecedor} className="grid grid-cols-1 gap-3 rounded-xl border border-dashed border-[#9CA3AF] p-5 sm:grid-cols-3">
        <label className="rotulo">
          Novo fornecedor
          <input name="nome" required maxLength={120} placeholder="Razão social ou nome" className="campo" />
        </label>
        <label className="rotulo">
          CNPJ
          <input name="cnpj" required inputMode="numeric" placeholder="00.000.000/0000-00" className="campo font-mono" />
        </label>
        <label className="rotulo">
          Planejador responsável
          <SelectPlanejador planejadores={planejadores} />
        </label>
        <div className="sm:col-span-3">
          <BotaoEnviar classe="btn-escuro" pendente="Cadastrando…">
            + Cadastrar fornecedor
          </BotaoEnviar>
        </div>
      </form>

      {fornecedores.length === 0 && <p className="cartao p-6 text-center text-apagado">Nenhum fornecedor cadastrado.</p>}

      {fornecedores.map((f) => {
        const daqui = usuarios.filter((u) => u.fornecedor_id === f.id);
        const pendentes = convites.filter((c) => c.fornecedor_id === f.id);
        return (
          <article key={f.id} className={`cartao flex flex-col gap-4 p-5 ${f.ativo ? "" : "opacity-75"}`}>
            <form action={salvarFornecedor} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="id" value={f.id} />
              <label className="rotulo min-w-48 flex-[3_1_220px]">
                Nome
                <input name="nome" required maxLength={120} defaultValue={f.nome} className="campo" />
                <span className="font-mono text-xs font-normal text-apagado">{cnpjFormatado(f.cnpj)}</span>
              </label>
              <label className="rotulo min-w-48 flex-[2_1_200px]">
                Planejador responsável
                <SelectPlanejador planejadores={planejadores} valor={f.planejador_id} />
              </label>
              <label className="flex min-h-12 items-center gap-2 text-[15px]">
                <input type="checkbox" name="ativo" defaultChecked={f.ativo} className="h-5 w-5 accent-marca" />
                Ativo
              </label>
              <BotaoEnviar classe="btn-claro min-h-12">Salvar</BotaoEnviar>
            </form>

            {(f.faltas > 0 || f.bloqueado) && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-4 py-3 text-sm ${
                  f.bloqueado ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-950"
                }`}
              >
                <span>
                  {f.bloqueado ? <b>Bloqueado por faltas. </b> : null}
                  {f.faltas} {f.faltas === 1 ? "falta registrada" : "faltas registradas"} (não compareceu).
                </span>
                <form action={desbloquearFornecedor}>
                  <input type="hidden" name="id" value={f.id} />
                  <BotaoEnviar classe="btn-claro text-sm" pendente="…">
                    {f.bloqueado ? "Desbloquear e zerar faltas" : "Zerar faltas"}
                  </BotaoEnviar>
                </form>
              </div>
            )}

            <div className="flex flex-col gap-2 border-t border-[#ECEEEA] pt-3">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-apagado">Acesso ao link de agendamento</h3>
              {daqui.length === 0 && pendentes.length === 0 && (
                <p className="text-sm text-apagado">Ninguém deste fornecedor tem acesso ainda.</p>
              )}
              {daqui.map((u) => (
                <div key={u.id} className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm">
                    ✓ <b>{u.nome}</b> · <span className="[overflow-wrap:anywhere]">{u.email}</span>
                  </p>
                  <details className="relative">
                    <summary className="btn cursor-pointer list-none border border-red-700 bg-white text-sm text-red-800 hover:bg-red-50">
                      Remover acesso…
                    </summary>
                    <form
                      action={removerUsuarioFornecedor}
                      className="absolute right-0 z-10 mt-2 flex w-64 flex-col gap-2 rounded-xl border border-linha bg-white p-3 shadow-lg"
                    >
                      <input type="hidden" name="id" value={u.id} />
                      <span className="text-sm">{u.nome} não vai mais entrar no link de agendamento. Confirmar?</span>
                      <BotaoEnviar classe="btn bg-red-700 text-sm text-white" pendente="Removendo…">
                        Sim, remover
                      </BotaoEnviar>
                    </form>
                  </details>
                </div>
              ))}
              {pendentes.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-[#9CA3AF] p-3">
                  <span className="text-sm [overflow-wrap:anywhere]">
                    Convite pendente · <b>{c.email}</b>
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <CopiarConvite token={c.token} empresa={nomeEmpresa} fornecedor />
                    <form action={cancelarConviteFornecedor}>
                      <input type="hidden" name="id" value={c.id} />
                      <BotaoEnviar classe="btn border border-red-700 bg-white text-sm text-red-800" pendente="…">
                        Cancelar
                      </BotaoEnviar>
                    </form>
                  </div>
                </div>
              ))}
              <form action={convidarUsuarioFornecedor} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="fornecedor_id" value={f.id} />
                <label className="rotulo min-w-48 flex-[3_1_220px] text-sm">
                  Convidar usuário do fornecedor
                  <input name="email" type="email" required maxLength={200} placeholder="contato@fornecedor.com.br" className="campo" />
                </label>
                <BotaoEnviar classe="btn-claro min-h-12" pendente="Criando…">
                  Criar convite
                </BotaoEnviar>
              </form>
            </div>
          </article>
        );
      })}
    </main>
  );
}
