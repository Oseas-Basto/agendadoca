import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { garantirFornecedor, obterConta } from "../conta";
import { formatarZap } from "@/lib/telefone";
import { criarMotorista, criarTransportadora, salvarMotorista, salvarTransportadora } from "./actions";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ ok?: string; erro?: string }> };

type Motorista = { id: string; nome: string; whatsapp: string; ativo: boolean };
type Transportadora = {
  id: string;
  nome: string;
  cnpj: string | null;
  email: string | null;
  whatsapp: string | null;
  ativa: boolean;
  bloqueada: boolean;
  faltas: number;
  motoristas: Motorista[];
};

export const metadata = { title: "Transportadoras · AgendaDoca" };

function formatarCnpj(c: string | null) {
  if (!c || c.length !== 14) return c ?? "—";
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}

export default async function Transportadoras({ params, searchParams }: Props) {
  const { slug } = await params;
  const { ok, erro } = await searchParams;
  await garantirFornecedor(slug);
  const { supabase } = await obterConta(slug);

  const { data, error } = await supabase
    .from("transportadoras")
    .select("id, nome, cnpj, email, whatsapp, ativa, bloqueada, faltas, motoristas!motoristas_transportadora_id_fkey(id, nome, whatsapp, ativo)")
    .order("nome");
  const lista = ((data ?? []) as unknown as Transportadora[]).map((t) => ({
    ...t,
    motoristas: [...(t.motoristas ?? [])].sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.nome.localeCompare(b.nome)),
  }));

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Transportadoras e motoristas</h1>
        <p className="text-[#3E4C55]">
          Só a sua empresa vê esta lista. Na hora de agendar, é só escolher e digitar a placa.
        </p>
      </div>

      {ok && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
          {ok}
        </p>
      )}
      <AvisoErro mensagem={erro ?? (error ? "Não foi possível carregar as transportadoras." : undefined)} />

      <details id="nova" open={lista.length === 0} className="scroll-mt-4">
        <summary className="btn-marca inline-flex min-h-12 cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden">
          + Cadastrar transportadora
        </summary>
        <form
          action={criarTransportadora}
          className="mt-3 flex flex-col gap-3 rounded-xl border border-dashed border-[#9CA3AF] p-5"
        >
          <input type="hidden" name="slug" value={slug} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="rotulo">
              Nome
              <input name="nome" required maxLength={80} className="campo" />
            </label>
            <label className="rotulo">
              CNPJ
              <input name="cnpj" required inputMode="numeric" placeholder="00.000.000/0000-00" className="campo font-mono" />
            </label>
            <label className="rotulo">
              E-mail (opcional)
              <input name="email" type="email" placeholder="contato@empresa.com.br" className="campo" />
            </label>
            <label className="rotulo">
              Telefone (opcional)
              <input name="telefone" type="tel" placeholder="(11) 98765-4321" className="campo font-mono" />
            </label>
          </div>
          <div>
            <BotaoEnviar classe="btn-marca" pendente="Cadastrando…">
              Cadastrar
            </BotaoEnviar>
          </div>
        </form>
      </details>

      {lista.length === 0 && !error && (
        <p className="cartao p-5 text-apagado">Nenhuma transportadora cadastrada. Cadastre a primeira no formulário acima.</p>
      )}

      {lista.map((t) => (
        <article key={t.id} id={`t-${t.id}`} className={`cartao flex scroll-mt-4 flex-col gap-4 p-5 ${t.ativa ? "" : "opacity-75"}`}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{t.nome}</h2>
            <span className="font-mono text-sm text-apagado">{formatarCnpj(t.cnpj)}</span>
            {t.email && <span className="text-sm text-apagado">{t.email}</span>}
            {t.whatsapp && <span className="font-mono text-sm text-apagado">{formatarZap(t.whatsapp)}</span>}
            {t.bloqueada && (
              <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-900">
                Bloqueada pelo armazém ({t.faltas} faltas)
              </span>
            )}
            {!t.ativa && <span className="rounded-full bg-gray-200 px-2.5 py-0.5 text-xs font-bold text-gray-700">Inativa</span>}
          </div>

          <details className="rounded-lg border border-linha">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold">Editar transportadora</summary>
            <form action={salvarTransportadora} className="flex flex-wrap items-end gap-3 border-t border-linha p-4">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="id" value={t.id} />
              <label className="rotulo min-w-40 flex-[2_1_200px]">
                Nome
                <input name="nome" required maxLength={80} defaultValue={t.nome} className="campo" />
              </label>
              <label className="rotulo min-w-40 flex-[1_1_180px]">
                CNPJ
                <input name="cnpj" required inputMode="numeric" defaultValue={formatarCnpj(t.cnpj)} className="campo font-mono" />
              </label>
              <label className="rotulo min-w-40 flex-[2_1_200px]">
                E-mail (opcional)
                <input name="email" type="email" defaultValue={t.email ?? ""} className="campo" />
              </label>
              <label className="rotulo min-w-40 flex-[1_1_180px]">
                Telefone (opcional)
                <input name="telefone" type="tel" defaultValue={t.whatsapp ? formatarZap(t.whatsapp) : ""} className="campo font-mono" />
              </label>
              <label className="flex min-h-12 items-center gap-2 text-[15px]">
                <input type="checkbox" name="ativa" defaultChecked={t.ativa} className="h-5 w-5 accent-marca" />
                Ativa
              </label>
              <BotaoEnviar classe="btn-claro min-h-12">Salvar</BotaoEnviar>
            </form>
          </details>

          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-apagado">Motoristas</h3>
            {t.motoristas.length === 0 && <p className="text-sm text-apagado">Nenhum motorista cadastrado.</p>}
            {t.motoristas.map((m) => (
              <form
                key={m.id}
                action={salvarMotorista}
                className={`flex flex-wrap items-end gap-3 rounded-lg bg-chao p-3 ${m.ativo ? "" : "opacity-75"}`}
              >
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="transportadora_id" value={t.id} />
                <label className="rotulo min-w-40 flex-[2_1_180px]">
                  Nome
                  <input name="nome" required maxLength={80} defaultValue={m.nome} className="campo" />
                </label>
                <label className="rotulo min-w-40 flex-[1_1_170px]">
                  WhatsApp
                  <input name="whatsapp" type="tel" required defaultValue={formatarZap(m.whatsapp)} className="campo font-mono" />
                </label>
                <label className="flex min-h-12 items-center gap-2 text-[15px]">
                  <input type="checkbox" name="ativo" defaultChecked={m.ativo} className="h-5 w-5 accent-marca" />
                  Ativo
                </label>
                <BotaoEnviar classe="btn-claro min-h-12">Salvar</BotaoEnviar>
              </form>
            ))}

            <form action={criarMotorista} className="flex flex-wrap items-end gap-3 rounded-lg border border-dashed border-[#9CA3AF] p-3">
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="transportadora_id" value={t.id} />
              <label className="rotulo min-w-40 flex-[2_1_180px]">
                Novo motorista
                <input name="nome" required maxLength={80} placeholder="Nome" className="campo" />
              </label>
              <label className="rotulo min-w-40 flex-[1_1_170px]">
                WhatsApp
                <input name="whatsapp" type="tel" required placeholder="(11) 98765-4321" className="campo font-mono" />
              </label>
              <BotaoEnviar classe="btn-escuro min-h-12" pendente="Salvando…">
                + Adicionar
              </BotaoEnviar>
            </form>
          </div>
        </article>
      ))}

    </main>
  );
}
