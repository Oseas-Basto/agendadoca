import Link from "next/link";
import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { exigirPapel } from "@/lib/papel";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { CopiarConvite } from "../configuracoes/CopiarConvite";
import { BuscaFornecedor } from "./BuscaFornecedor";
import { CadastrarPlanejador } from "./CadastrarPlanejador";
import { LinkFornecedor } from "./LinkFornecedor";
import { NovoFornecedor } from "./NovoFornecedor";
import {
  cancelarConviteFornecedor,
  convidarUsuarioFornecedor,
  desbloquearFornecedor,
  removerUsuarioFornecedor,
  salvarFornecedor,
} from "./actions";

type Props = { searchParams: Promise<{ ok?: string; erro?: string; q?: string; editar?: string }> };

type Fornecedor = {
  id: string;
  nome: string;
  cnpj: string;
  planejador_id: string | null;
  ativo: boolean;
  faltas: number;
  bloqueado: boolean;
  email_acesso: string | null;
  razao_social: string | null;
  telefone: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  contato_nome: string | null;
  contato_email: string | null;
};
type Planejador = { id: string; nome: string };
type UsuarioForn = { id: string; fornecedor_id: string; nome: string; email: string };
type Convite = { id: string; email: string; token: string; expira_em: string; fornecedor_id: string };
type ConvitePlanejador = { id: string; email: string; token: string; expira_em: string; planejador_de_fornecedor_id: string };

export const metadata = { title: "Fornecedores · AgendaDoca" };

function cnpjFormatado(c: string) {
  return c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}

function normalizar(texto: string) {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function Selo({ children, classe = "bg-chao text-apagado" }: { children: React.ReactNode; classe?: string }) {
  return <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${classe}`}>{children}</span>;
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
  const { ok, erro, q, editar } = await searchParams;
  const busca = (q ?? "").trim().slice(0, 120);
  // Admin e planejador veem todos os fornecedores da empresa (para
  // pesquisar e saber de qual planejador cada um é); editar e gerar
  // link, o planejador só faz nos dele — as actions e o banco conferem.
  const papel = await exigirPapel(["admin", "planejador"]);
  const ehAdmin = papel === "admin";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [{ data: fornData }, { data: planData }, { data: usuData }, { data: convData }, { data: convPlanData }, { data: empresa }] =
    await Promise.all([
      supabase
        .from("fornecedores")
        .select("id, nome, cnpj, planejador_id, ativo, faltas, bloqueado, email_acesso, razao_social, telefone, logradouro, numero, complemento, bairro, cidade, uf, cep, contato_nome, contato_email")
        .order("nome"),
      // Nomes dos planejadores: admin e planejador veem (para saber de
      // quem é cada fornecedor na pesquisa).
      supabase.from("usuarios").select("id, nome").eq("papel", "planejador").eq("ativo", true).order("nome"),
      ehAdmin
        ? supabase.from("usuarios_fornecedor").select("id, fornecedor_id, nome, email").order("nome")
        : Promise.resolve({ data: [] }),
      ehAdmin
        ? supabase
            .from("convites")
            .select("id, email, token, expira_em, fornecedor_id")
            .not("fornecedor_id", "is", null)
            .is("aceito_em", null)
            .gt("expira_em", new Date().toISOString())
        : Promise.resolve({ data: [] }),
      ehAdmin
        ? supabase
            .from("convites")
            .select("id, email, token, expira_em, planejador_de_fornecedor_id")
            .not("planejador_de_fornecedor_id", "is", null)
            .is("aceito_em", null)
            .gt("expira_em", new Date().toISOString())
        : Promise.resolve({ data: [] }),
      supabase.from("empresas").select("nome").maybeSingle(),
    ]);
  const fornecedores = (fornData ?? []) as Fornecedor[];
  const planejadores = (planData ?? []) as Planejador[];
  const usuarios = (usuData ?? []) as UsuarioForn[];
  const convites = (convData ?? []) as Convite[];
  const convitesPlanejador = (convPlanData ?? []) as ConvitePlanejador[];
  const nomeEmpresa = (empresa?.nome as string | undefined) ?? "o armazém";

  // Links permanentes e últimos acessos: tabelas só do servidor (service
  // role), filtradas pela empresa de quem está logado. O caminho do link
  // (token) só é buscado para fornecedores que a pessoa pode editar —
  // admin: todos; planejador: só os dele. De fornecedor alheio, o
  // planejador só sabe que existe link ativo, nunca o endereço dele.
  const admin = createAdminClient();
  const { data: perfil } = user
    ? await supabase.from("usuarios").select("empresa_id").eq("id", user.id).maybeSingle()
    : { data: null };
  const empresaId = perfil?.empresa_id as string | undefined;
  const linkAtivoDesde = new Map<string, string>();
  const linkCaminho = new Map<string, string>();
  const ultimoAcesso = new Map<string, string>();
  const idsVisiveis = fornecedores.map((f) => f.id);
  const idsEditaveis = fornecedores
    .filter((f) => ehAdmin || f.planejador_id === user?.id)
    .map((f) => f.id);
  if (admin && empresaId && idsVisiveis.length > 0) {
    const [{ data: links }, { data: linksEditaveis }, { data: acessos }] = await Promise.all([
      admin
        .from("fornecedor_links")
        .select("fornecedor_id, criado_em")
        .eq("empresa_id", empresaId)
        .in("fornecedor_id", idsVisiveis)
        .is("revogado_em", null),
      idsEditaveis.length > 0
        ? admin
            .from("fornecedor_links")
            .select("fornecedor_id, token")
            .eq("empresa_id", empresaId)
            .in("fornecedor_id", idsEditaveis)
            .is("revogado_em", null)
        : Promise.resolve({ data: [] }),
      idsEditaveis.length > 0
        ? admin
            .from("acessos_fornecedor")
            .select("fornecedor_id, criado_em")
            .eq("empresa_id", empresaId)
            .in("fornecedor_id", idsEditaveis)
            .eq("evento", "login_sucesso")
            .order("criado_em", { ascending: false })
            .limit(200)
        : Promise.resolve({ data: [] }),
    ]);
    for (const l of links ?? []) {
      linkAtivoDesde.set(l.fornecedor_id as string, l.criado_em as string);
    }
    for (const l of linksEditaveis ?? []) {
      // Links gerados antes da migration 0032 não têm o token guardado:
      // ficam sem caminho até gerar um novo uma vez.
      if (l.token) linkCaminho.set(l.fornecedor_id as string, `/f/${l.token as string}`);
    }
    for (const a of acessos ?? []) {
      const fid = a.fornecedor_id as string | null;
      if (fid && !ultimoAcesso.has(fid)) ultimoAcesso.set(fid, a.criado_em as string);
    }
  }

  const nomePlanejador = new Map(planejadores.map((p) => [p.id, p.nome]));
  const hrefFornecedor = (id: string | null) => {
    const params = new URLSearchParams();
    if (busca) params.set("q", busca);
    if (id) params.set("editar", id);
    const query = params.toString();
    return `/painel/fornecedores${query ? `?${query}` : ""}${id ? `#fornecedor-${id}` : ""}`;
  };

  return (
    <main className="flex w-full max-w-7xl flex-col gap-6 p-4 sm:p-8">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-apagado">Quem pode agendar entregas e retiradas</span>
        <h1 className="text-3xl font-bold tracking-tight">Fornecedores</h1>
        <p className="text-sm text-apagado">
          {ehAdmin ? (
            <>
              Caminho recomendado: cadastre o fornecedor com o e-mail de acesso ou do contato e o <b>link permanente</b> já nasce gerado, pronto para copiar. Ele
              abre o link e entra com o código enviado a esse e-mail, sem senha. O convite com senha fica como
              alternativa dentro de cada fornecedor.
            </>
          ) : (
            <>
              Pesquise qualquer fornecedor da empresa e veja de qual planejador ele é. Nos <b>seus</b> fornecedores,
              você cadastra (o <b>link permanente</b> já nasce gerado se houver e-mail), edita e gera o link de acesso (código por e-mail, sem senha); nos dos
              outros, é só consulta.
            </>
          )}
        </p>
      </div>

      {ok && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
          {ok}
        </p>
      )}
      <AvisoErro mensagem={erro} />

      {ehAdmin && planejadores.length === 0 && (
        <p className="rounded-lg bg-amber-100 px-4 py-3 text-sm text-amber-950">
          Nenhum planejador cadastrado ainda.{" "}
          <Link href="/painel/configuracoes#equipe" className="font-semibold underline underline-offset-2">
            Convidar em Configurações → Equipe
          </Link>{" "}
          com o papel “Planejador de materiais”.
        </p>
      )}

      <details open={fornecedores.length === 0} className="cartao p-5">
        <summary className="cursor-pointer text-base font-semibold">＋ Cadastrar novo fornecedor</summary>
        <NovoFornecedor>
          {ehAdmin && (
            <label className="rotulo xl:col-span-2">
              Planejador responsável
              <SelectPlanejador planejadores={planejadores} />
            </label>
          )}
        </NovoFornecedor>
      </details>

      {fornecedores.length === 0 ? (
        <p className="cartao p-6 text-center text-apagado">
          {ehAdmin
            ? "Nenhum fornecedor cadastrado ainda. Use “Cadastrar novo fornecedor” acima para começar."
            : "Nenhum fornecedor cadastrado ainda. Use “Cadastrar novo fornecedor” acima — ele já fica como seu."}
        </p>
      ) : (
        <BuscaFornecedor
          buscaInicial={busca}
          editar={editar ?? null}
          itens={fornecedores.map((f) => {
            const daqui = usuarios.filter((u) => u.fornecedor_id === f.id);
            const pendentes = convites.filter((c) => c.fornecedor_id === f.id);
            const convitePlanejador = convitesPlanejador.find((c) => c.planejador_de_fornecedor_id === f.id);
            const podeEditar = ehAdmin || f.planejador_id === user?.id;
            const aberto = podeEditar && editar === f.id;
            const planejadorNome = f.planejador_id ? nomePlanejador.get(f.planejador_id) : null;
            return {
              id: f.id,
              texto: normalizar([f.nome, f.email_acesso ?? "", planejadorNome ?? ""].join(" ")),
              cnpj: f.cnpj,
              aberto,
              conteudo: (
          <article
            key={f.id}
            id={`fornecedor-${f.id}`}
            className={`cartao flex scroll-mt-24 flex-col gap-4 p-5 ${f.ativo ? "" : "opacity-75"}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">{f.nome}</h2>
                <p className="text-sm text-apagado">
                  <span className="font-mono">{cnpjFormatado(f.cnpj)}</span>
                  {planejadorNome
                    ? ` · Planejador: ${planejadorNome}${!ehAdmin && f.planejador_id === user?.id ? " (você)" : ""}`
                    : " · Sem planejador responsável"}
                  {f.email_acesso ? (
                    <>
                      {" · "}
                      <span className="[overflow-wrap:anywhere]">{f.email_acesso}</span>
                    </>
                  ) : (
                    " · Sem e-mail de acesso"
                  )}
                  {(f.contato_nome || f.contato_email) && (
                    <>
                      {" · Contato: "}
                      {[f.contato_nome, f.contato_email].filter(Boolean).join(" · ")}
                    </>
                  )}
                  {(f.cidade || f.telefone) && (
                    <>
                      {" · "}
                      {[f.cidade && f.uf ? `${f.cidade}/${f.uf}` : f.cidade, f.telefone]
                        .filter(Boolean)
                        .join(" · ")}
                    </>
                  )}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {f.ativo ? (
                    <Selo classe="bg-green-100 text-green-900">Ativo</Selo>
                  ) : (
                    <Selo classe="bg-red-100 text-red-900">Inativo</Selo>
                  )}
                  {linkAtivoDesde.has(f.id) ? (
                    <Selo classe="bg-blue-100 text-blue-900">Link ativo</Selo>
                  ) : (
                    <Selo>Sem link</Selo>
                  )}
                  {!f.planejador_id && <Selo classe="bg-amber-100 text-amber-950">Sem planejador</Selo>}
                  {!f.email_acesso && <Selo classe="bg-amber-100 text-amber-950">Sem e-mail de acesso</Selo>}
                  {f.bloqueado ? (
                    <Selo classe="bg-red-100 text-red-900">Bloqueado por faltas</Selo>
                  ) : f.faltas > 0 ? (
                    <Selo classe="bg-amber-100 text-amber-950">
                      {f.faltas} {f.faltas === 1 ? "falta" : "faltas"}
                    </Selo>
                  ) : null}
                  {daqui.length > 0 && (
                    <Selo>
                      {daqui.length} {daqui.length === 1 ? "usuário com senha" : "usuários com senha"}
                    </Selo>
                  )}
                  {pendentes.length > 0 && (
                    <Selo classe="bg-amber-100 text-amber-950">
                      {pendentes.length} {pendentes.length === 1 ? "convite pendente" : "convites pendentes"}
                    </Selo>
                  )}
                </div>
              </div>
              {podeEditar ? (
                <Link
                  href={hrefFornecedor(aberto ? null : f.id)}
                  className={`${aberto ? "btn-claro" : "btn-escuro"} ml-auto shrink-0`}
                >
                  {aberto ? "Fechar" : "Editar"}
                </Link>
              ) : (
                <span className="ml-auto shrink-0 text-sm text-apagado">Só consulta</span>
              )}
            </div>

            {aberto && (
              <>
            <form action={salvarFornecedor} className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-12">
              <input type="hidden" name="id" value={f.id} />
              <label className="rotulo sm:col-span-2 xl:col-span-4">
                Nome
                <input name="nome" required maxLength={120} defaultValue={f.nome} className="campo" />
                <span className="font-mono text-xs font-normal text-apagado">{cnpjFormatado(f.cnpj)}</span>
              </label>
              {ehAdmin && (
                <label className="rotulo xl:col-span-3">
                  Planejador responsável
                  <SelectPlanejador planejadores={planejadores} valor={f.planejador_id} />
                </label>
              )}
              <label className={`rotulo ${ehAdmin ? "xl:col-span-4" : "xl:col-span-7"}`}>
                E-mail de acesso (código do link)
                <input
                  name="email_acesso"
                  type="email"
                  maxLength={200}
                  defaultValue={f.email_acesso ?? ""}
                  placeholder="contato@fornecedor.com.br"
                  className="campo"
                />
              </label>
              <label className="flex min-h-12 items-center gap-2 text-[15px] sm:mt-[26px] xl:col-span-1">
                <input type="checkbox" name="ativo" defaultChecked={f.ativo} className="h-5 w-5 accent-marca" />
                Ativo
              </label>
              <label className="rotulo sm:col-span-2 xl:col-span-8">
                Razão social
                <input name="razao_social" maxLength={160} defaultValue={f.razao_social ?? ""} className="campo" />
              </label>
              <label className="rotulo xl:col-span-4">
                Telefone
                <input name="telefone" type="tel" maxLength={30} defaultValue={f.telefone ?? ""} className="campo" />
              </label>
              <label className="rotulo sm:col-span-2 xl:col-span-5">
                Endereço (rua/avenida)
                <input name="logradouro" maxLength={160} defaultValue={f.logradouro ?? ""} className="campo" />
              </label>
              <label className="rotulo xl:col-span-2">
                Número
                <input name="numero" maxLength={20} defaultValue={f.numero ?? ""} className="campo" />
              </label>
              <label className="rotulo xl:col-span-2">
                Complemento
                <input name="complemento" maxLength={80} defaultValue={f.complemento ?? ""} className="campo" />
              </label>
              <label className="rotulo xl:col-span-3">
                Bairro
                <input name="bairro" maxLength={80} defaultValue={f.bairro ?? ""} className="campo" />
              </label>
              <label className="rotulo xl:col-span-2">
                CEP
                <input name="cep" inputMode="numeric" maxLength={10} defaultValue={f.cep ?? ""} className="campo font-mono" />
              </label>
              <label className="rotulo xl:col-span-3">
                Cidade
                <input name="cidade" maxLength={80} defaultValue={f.cidade ?? ""} className="campo" />
              </label>
              <label className="rotulo xl:col-span-1">
                UF
                <input name="uf" maxLength={2} defaultValue={f.uf ?? ""} className="campo uppercase" />
              </label>
              <label className="rotulo xl:col-span-3">
                Nome do contato
                <input name="contato_nome" maxLength={120} defaultValue={f.contato_nome ?? ""} placeholder="Pessoa de referência" className="campo" />
              </label>
              <label className="rotulo xl:col-span-3">
                E-mail do contato
                <input name="contato_email" type="email" maxLength={200} defaultValue={f.contato_email ?? ""} placeholder="contato@fornecedor.com.br" className="campo" />
              </label>
              <div className="flex justify-end sm:col-span-2 xl:col-span-12">
                <BotaoEnviar classe="btn-claro min-h-12">Salvar alterações</BotaoEnviar>
              </div>
            </form>

            {ehAdmin &&
              !f.planejador_id &&
              (convitePlanejador ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[#9CA3AF] p-4">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-semibold [overflow-wrap:anywhere]">
                      Convite de planejador pendente: {convitePlanejador.email}
                    </span>
                    <span className="text-sm text-apagado">
                      Ao aceitar, a pessoa já fica como planejador responsável deste fornecedor.
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <CopiarConvite token={convitePlanejador.token} empresa={nomeEmpresa} />
                    <form action={cancelarConviteFornecedor}>
                      <input type="hidden" name="id" value={convitePlanejador.id} />
                      <BotaoEnviar
                        classe="btn border border-red-700 bg-white text-sm text-red-800 hover:bg-red-50"
                        pendente="Cancelando…"
                      >
                        Cancelar
                      </BotaoEnviar>
                    </form>
                  </div>
                </div>
              ) : (
                <CadastrarPlanejador fornecedorId={f.id} fornecedorNome={f.nome} empresaNome={nomeEmpresa} />
              ))}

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
                {ehAdmin && (
                  <form action={desbloquearFornecedor}>
                    <input type="hidden" name="id" value={f.id} />
                    <BotaoEnviar classe="btn-claro text-sm" pendente="…">
                      {f.bloqueado ? "Desbloquear e zerar faltas" : "Zerar faltas"}
                    </BotaoEnviar>
                  </form>
                )}
              </div>
            )}

            <div className="flex flex-col gap-2 border-t border-linha pt-3">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-apagado">
                Link permanente de acesso — recomendado (código por e-mail)
              </h3>
              <LinkFornecedor
                fornecedorId={f.id}
                fornecedorNome={f.nome}
                empresaNome={nomeEmpresa}
                emailAcesso={f.email_acesso}
                linkAtivoDesde={linkAtivoDesde.get(f.id) ?? null}
                linkCaminho={linkCaminho.get(f.id) ?? null}
                ultimoAcesso={ultimoAcesso.get(f.id) ?? null}
                configurado={!!admin}
              />
            </div>

            {ehAdmin && (
            <details className="border-t border-linha pt-3">
              <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wider text-apagado">
                Acesso com senha — alternativa (convite)
                {daqui.length + pendentes.length > 0
                  ? ` · ${daqui.length} ${daqui.length === 1 ? "usuário" : "usuários"}, ${pendentes.length} ${pendentes.length === 1 ? "convite pendente" : "convites pendentes"}`
                  : ""}
              </summary>
              <div className="mt-3 flex flex-col gap-2">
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
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-[#93C5FD] p-3">
                  <span className="text-sm [overflow-wrap:anywhere]">
                    Convite pendente · <b>{c.email}</b>
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <CopiarConvite token={c.token} empresa={nomeEmpresa} fornecedor />
                    <details className="relative">
                      <summary className="btn cursor-pointer list-none border border-red-700 bg-white text-sm text-red-800 hover:bg-red-50">
                        Cancelar convite…
                      </summary>
                      <form
                        action={cancelarConviteFornecedor}
                        className="absolute right-0 z-10 mt-2 flex w-64 flex-col gap-2 rounded-xl border border-linha bg-white p-3 shadow-lg"
                      >
                        <input type="hidden" name="id" value={c.id} />
                        <span className="text-sm">O convite para {c.email} vai parar de funcionar. Confirmar?</span>
                        <BotaoEnviar classe="btn bg-red-700 text-sm text-white" pendente="Cancelando…">
                          Sim, cancelar
                        </BotaoEnviar>
                      </form>
                    </details>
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
            </details>
            )}
              </>
            )}
              </article>
              ),
            };
          })}
        />
      )}
    </main>
  );
}
