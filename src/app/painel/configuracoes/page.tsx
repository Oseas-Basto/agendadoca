import { AvisoErro } from "@/components/AvisoErro";
import { BotaoEnviar } from "@/components/BotaoEnviar";
import { FUSO } from "@/lib/datas";
import { exigirPapel, type Papel } from "@/lib/papel";
import { duracaoEstimada, duracaoTexto } from "@/lib/tipos";
import { createClient } from "@/lib/supabase/server";
import {
  criarBloqueio,
  criarDoca,
  criarDocasEmMassa,
  criarTipo,
  excluirBloqueio,
  excluirMotorista,
  salvarDoca,
  salvarHorarioUnidade,
  salvarMotorista,
  salvarTipo,
  salvarUnidade,
} from "./actions";
import { mascararDocumento, soDigitos } from "@/lib/motoristas";
import { CopiarLink } from "./CopiarLink";
import { Equipe } from "./Equipe";

export const metadata = { title: "Configurações · AgendaDoca" };

type Props = { searchParams: Promise<{ ok?: string; erro?: string; motorista_q?: string }> };

type Motorista = {
  id: string;
  documento: string;
  nome: string;
  foto: string | null;
  ultima_utilizacao_em: string;
};

type Unidade = {
  id: string;
  nome: string;
  slug_publico: string;
  antecedencia_min_h: number;
  limite_faltas: number | null;
  aprovacao_automatica: boolean;
  limite_diario_fornecedor: number | null;
  tolerancia_no_show_min: number;
  limite_espera_min: number;
  foto_obrigatoria: boolean;
  aviso_privacidade: string | null;
  retencao_meses: number;
  capacidade_descarga: number | null;
  capacidade_carga: number | null;
  aviso_chegada: string | null;
  aviso_chegada_ativo: boolean;
  conferencia_documental: boolean;
  itens_conferencia: string[];
};
type Doca = { id: string; nome: string; operacao: "recebimento" | "expedicao" | "ambas"; ativa: boolean };
type Janela = { dia_semana: number; hora_inicio: string; hora_fim: string; intervalo_slot_min: number };
type Tipo = { id: string; nome: string; duracao_min: number; minutos_por_palete: number; ativo: boolean };
type Membro = { id: string; nome: string; email: string; papel: Papel; ativo: boolean };
type Convite = { id: string; email: string; papel: Membro["papel"]; token: string; expira_em: string };

type Bloqueio = { id: string; doca_id: string | null; inicio: string; fim: string; motivo: string | null; docas: { nome: string } | null };

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0]; // semana começando na segunda
const OPERACOES = [
  ["recebimento", "Recebimento"],
  ["expedicao", "Expedição"],
  ["ambas", "Ambas"],
] as const;
const INTERVALOS = [15, 30, 60];

/** "28 paletes = 1h20" (mesma conta do banco). */
function exemploTipo(t: Tipo): string {
  const porPalete = Number(t.minutos_por_palete);
  if (!porPalete) return `Sempre ${duracaoTexto(t.duracao_min)}`;
  return `28 paletes = ${duracaoTexto(duracaoEstimada(t.duracao_min, porPalete, 28))}`;
}

function quando(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function quandoAno(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));
}

function Secao({ id, titulo, descricao, children }: { id: string; titulo: string; descricao: string; children: React.ReactNode }) {
  return (
    <section
      id={id}
      className="flex scroll-mt-24 flex-col gap-4 sm:scroll-mt-36 md:scroll-mt-48 lg:scroll-mt-36 xl:scroll-mt-24"
    >
      <div className="flex flex-col gap-1 border-b-2 border-ink pb-2">
        <h2 className="text-xl font-semibold">{titulo}</h2>
        <p className="text-sm text-apagado">{descricao}</p>
      </div>
      {children}
    </section>
  );
}

export default async function Configuracoes({ searchParams }: Props) {
  const { ok, erro, motorista_q } = await searchParams;
  await exigirPapel(["admin"]);
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("usuarios").select("papel").eq("id", user?.id ?? "").maybeSingle();

  if (perfil?.papel !== "admin") {
    return (
      <main className="flex max-w-3xl flex-col gap-4 p-4 sm:p-8">
        <h1 className="text-3xl font-bold tracking-tight">Configurações</h1>
        <p className="cartao p-6 text-apagado">Só administradores podem ver e alterar as configurações.</p>
      </main>
    );
  }

  const { data: unidadeData } = await supabase
    .from("unidades")
    .select(
      "id, nome, slug_publico, antecedencia_min_h, limite_faltas, aprovacao_automatica, limite_diario_fornecedor, tolerancia_no_show_min, limite_espera_min, foto_obrigatoria, aviso_privacidade, retencao_meses, capacidade_descarga, capacidade_carga, aviso_chegada, aviso_chegada_ativo, conferencia_documental, itens_conferencia",
    )
    .order("criado_em")
    .limit(1)
    .maybeSingle();
  const unidade = unidadeData as Unidade | null;

  if (!unidade) {
    return (
      <main className="flex max-w-3xl flex-col gap-4 p-4 sm:p-8">
        <h1 className="text-3xl font-bold tracking-tight">Configurações</h1>
        <p className="cartao p-6 text-apagado">Nenhuma unidade cadastrada para a sua empresa.</p>
      </main>
    );
  }

  const [
    { data: docasData },
    { data: tiposData },
    { data: bloqueiosData },
    { data: janelasData },
    { data: membrosData },
    { data: convitesData },
    { data: empresaData },
    motoristasRes,
  ] = await Promise.all([
    supabase.from("docas").select("id, nome, operacao, ativa").eq("unidade_id", unidade.id).order("nome"),
    supabase
      .from("tipos_carga")
      .select("id, nome, duracao_min, minutos_por_palete, ativo")
      .eq("unidade_id", unidade.id)
      .order("duracao_min")
      .order("nome"),
    supabase
      .from("bloqueios")
      .select("id, doca_id, inicio, fim, motivo, docas(nome)")
      .eq("unidade_id", unidade.id)
      .gte("fim", new Date().toISOString())
      .order("inicio"),
    supabase
      .from("janelas_unidade")
      .select("dia_semana, hora_inicio, hora_fim, intervalo_slot_min")
      .eq("unidade_id", unidade.id),
    supabase.from("usuarios").select("id, nome, email, papel, ativo").order("nome"),
    supabase
      .from("convites")
      .select("id, email, papel, token, expira_em")
      .is("fornecedor_id", null)
      .is("aceito_em", null)
      .gt("expira_em", new Date().toISOString())
      .order("criado_em"),
    supabase.from("empresas").select("nome").maybeSingle(),
    // Cadastro de motoristas da portaria; se a migration 0028 ainda não
    // rodou, a seção mostra um aviso em vez de quebrar a página
    supabase
      .from("motoristas_portaria")
      .select("id, documento, nome, foto, ultima_utilizacao_em")
      .order("ultima_utilizacao_em", { ascending: false })
      .limit(500),
  ]);
  const membros = (membrosData ?? []) as Membro[];
  const convites = (convitesData ?? []) as Convite[];
  const motoristasTodos = motoristasRes.error ? null : ((motoristasRes.data ?? []) as Motorista[]);
  const buscaMotorista = (motorista_q ?? "").trim().toLowerCase();
  const motoristas = (motoristasTodos ?? []).filter(
    (m) =>
      !buscaMotorista ||
      m.nome.toLowerCase().includes(buscaMotorista) ||
      (soDigitos(buscaMotorista) && m.documento.includes(soDigitos(buscaMotorista))),
  );
  const urlsFotoMotorista = new Map<string, string>();
  const caminhosFotoMotorista = [...new Set(motoristas.map((m) => m.foto).filter((f): f is string => !!f))];
  if (caminhosFotoMotorista.length) {
    const { data: assinadas } = await supabase.storage
      .from("fotos")
      .createSignedUrls(caminhosFotoMotorista.slice(0, 300), 3600);
    (assinadas ?? []).forEach((d) => d.path && d.signedUrl && urlsFotoMotorista.set(d.path, d.signedUrl));
  }
  const nomeEmpresa = (empresaData?.nome as string | undefined) ?? unidade.nome;
  const docas = (docasData ?? []) as Doca[];
  const tipos = (tiposData ?? []) as Tipo[];
  const bloqueios = (bloqueiosData ?? []) as unknown as Bloqueio[];

  const janelas = (janelasData ?? []) as Janela[];
  const intervalo = janelas[0]?.intervalo_slot_min ?? 30;
  const docasAtivas = docas.filter((d) => d.ativa);
  const docasDescarga = docasAtivas.filter((d) => d.operacao !== "expedicao").length;
  const docasCarga = docasAtivas.filter((d) => d.operacao !== "recebimento").length;

  return (
    <main className="flex max-w-5xl flex-col gap-10 p-4 sm:p-8">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-apagado">Unidade {unidade.nome}</span>
        <h1 className="text-3xl font-bold tracking-tight">Configurações</h1>
      </div>

      {/* Barra fixa: os links das seções continuam visíveis ao rolar a página */}
      <nav
        aria-label="Seções"
        className="sticky top-3 z-20 -mt-7 flex gap-2 overflow-x-auto rounded-xl border border-linha bg-chao/95 p-2 shadow-sm backdrop-blur print:hidden sm:flex-wrap sm:overflow-visible"
      >
        {[
          ["#unidade", "Link e regras"],
          ["#horario", "Horário e capacidade"],
          ["#docas", "Docas"],
          ["#tipos", "Tipos de carga"],
          ["#bloqueios", "Bloqueios"],
          ["#equipe", "Equipe"],
          ["#motoristas", "Motoristas"],
        ].map(([href, nome]) => (
          <a key={href} href={href} className="btn-claro shrink-0 whitespace-nowrap text-sm">
            {nome}
          </a>
        ))}
      </nav>

      {ok && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-900">
          {ok}
        </p>
      )}
      <AvisoErro mensagem={erro} />

      {/* ------------------------------------------------------------ */}
      <Secao id="unidade" titulo="Link e regras" descricao="O endereço que as transportadoras usam para agendar e as regras do link.">
        <div className="flex flex-col gap-2 fundo-marca rounded-xl p-5 text-chao">
          <span className="text-xs font-semibold uppercase tracking-wider text-gelo">Link público de agendamento</span>
          <CopiarLink slug={unidade.slug_publico} />
          <span className="text-sm text-[#BFDBFE]">
            Envie aos fornecedores. Eles entram com a conta criada pelo convite (em Fornecedores).
          </span>
        </div>

        <form action={salvarUnidade} className="cartao grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
          <input type="hidden" name="id" value={unidade.id} />
          <label className="rotulo">
            Nome da unidade
            <input name="nome" required maxLength={120} defaultValue={unidade.nome} className="campo" />
          </label>
          <label className="rotulo">
            Endereço do link
            <span className="flex items-center gap-1">
              <span className="font-mono text-sm text-apagado">/agendar/</span>
              <input
                name="slug_publico"
                required
                pattern="[a-z0-9\-]{3,60}"
                title="Letras minúsculas, números e hífen"
                defaultValue={unidade.slug_publico}
                className="campo font-mono"
              />
            </span>
            <span className="text-xs font-normal text-apagado">Se mudar, o link antigo para de funcionar.</span>
          </label>
          <label className="rotulo">
            Antecedência mínima para agendar
            <select name="antecedencia_min_h" defaultValue={String(unidade.antecedencia_min_h)} className="campo">
              {[0, 2, 4, 12, 24, 48, 72].map((h) => (
                <option key={h} value={h}>
                  {h === 0 ? "Sem antecedência" : `${h} horas`}
                </option>
              ))}
              {![0, 2, 4, 12, 24, 48, 72].includes(unidade.antecedencia_min_h) && (
                <option value={unidade.antecedencia_min_h}>{unidade.antecedencia_min_h} horas</option>
              )}
            </select>
          </label>
          <label className="rotulo">
            Bloqueio por não comparecimento
            <select name="limite_faltas" defaultValue={unidade.limite_faltas == null ? "" : String(unidade.limite_faltas)} className="campo">
              <option value="">Nunca bloquear</option>
              {[1, 2, 3, 4, 5, 10].map((n) => (
                <option key={n} value={n}>
                  Bloquear após {n} {n === 1 ? "falta" : "faltas"}
                </option>
              ))}
              {unidade.limite_faltas != null && ![1, 2, 3, 4, 5, 10].includes(unidade.limite_faltas) && (
                <option value={unidade.limite_faltas}>Bloquear após {unidade.limite_faltas} faltas</option>
              )}
            </select>
            <span className="text-xs font-normal text-apagado">Fornecedor bloqueado não agenda pelo link até você liberar em Fornecedores.</span>
          </label>
          <label className="rotulo">
            Agendamentos por fornecedor no mesmo dia
            <select
              name="limite_diario_fornecedor"
              defaultValue={unidade.limite_diario_fornecedor == null ? "" : String(unidade.limite_diario_fornecedor)}
              className="campo"
            >
              <option value="">Sem limite</option>
              {[1, 2, 3, 4, 5, 10, 20].map((n) => (
                <option key={n} value={n}>
                  Até {n} por dia
                </option>
              ))}
              {unidade.limite_diario_fornecedor != null && ![1, 2, 3, 4, 5, 10, 20].includes(unidade.limite_diario_fornecedor) && (
                <option value={unidade.limite_diario_fornecedor}>Até {unidade.limite_diario_fornecedor} por dia</option>
              )}
            </select>
            <span className="text-xs font-normal text-apagado">Vale para os pedidos feitos pelo link.</span>
          </label>
          <label className="rotulo">
            Marcar &ldquo;não compareceu&rdquo; após
            <select name="tolerancia_no_show_min" defaultValue={String(unidade.tolerancia_no_show_min)} className="campo">
              {[30, 60, 120, 240, 480].map((m) => (
                <option key={m} value={m}>
                  {duracaoTexto(m)} do fim do horário
                </option>
              ))}
              {![30, 60, 120, 240, 480].includes(unidade.tolerancia_no_show_min) && (
                <option value={unidade.tolerancia_no_show_min}>{duracaoTexto(unidade.tolerancia_no_show_min)} do fim do horário</option>
              )}
            </select>
            <span className="text-xs font-normal text-apagado">O sistema marca sozinho quem não fez check-in.</span>
          </label>
          <label className="rotulo">
            Alerta de estadia após
            <select name="limite_espera_min" defaultValue={String(unidade.limite_espera_min)} className="campo">
              {[120, 180, 240, 300, 360, 480].map((m) => (
                <option key={m} value={m}>
                  {duracaoTexto(m)} desde a chegada{m === 300 ? " (prazo da Lei 11.442)" : ""}
                </option>
              ))}
              {![120, 180, 240, 300, 360, 480].includes(unidade.limite_espera_min) && (
                <option value={unidade.limite_espera_min}>{duracaoTexto(unidade.limite_espera_min)} desde a chegada</option>
              )}
            </select>
            <span className="text-xs font-normal text-apagado">
              Admin, operador e planejador veem um alerta quando o veículo passa desse tempo e pode gerar custo de estadia.
            </span>
          </label>
          <label className="flex min-h-11 items-center gap-3 text-[15px] sm:col-span-2">
            <input
              type="checkbox"
              name="aprovacao_automatica"
              defaultChecked={unidade.aprovacao_automatica}
              className="h-5 w-5 accent-marca"
            />
            Aprovar automaticamente todos os pedidos quando o horário estiver livre (recomendado)
          </label>
          <fieldset className="flex flex-col gap-2 rounded-lg border border-linha p-4 sm:col-span-2">
            <legend className="px-1 text-sm font-medium">Conferência de documentos no recebimento</legend>
            <label className="flex min-h-11 items-center gap-3 text-[15px]">
              <input
                type="checkbox"
                name="conferencia_documental"
                defaultChecked={unidade.conferencia_documental}
                className="h-5 w-5 accent-marca"
              />
              Só chamar a descarga para a doca depois de conferir os documentos
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Itens da conferência (um por linha, até 15)
              <textarea
                name="itens_conferencia"
                rows={5}
                defaultValue={(unidade.itens_conferencia ?? []).join("\n")}
                className="campo font-normal"
              />
            </label>
            <span className="text-xs text-apagado">
              Com problema, o caminhão fica parado no pátio e o planejador e o fiscal recebem o aviso. O administrador pode liberar em urgência.
            </span>
          </fieldset>
          <fieldset className="flex flex-col gap-2 rounded-lg border border-linha p-4 sm:col-span-2">
            <legend className="px-1 text-sm font-medium">Aviso junto do código de agendamento</legend>
            <label className="flex min-h-11 items-center gap-3 text-[15px]">
              <input
                type="checkbox"
                name="aviso_chegada_ativo"
                defaultChecked={unidade.aviso_chegada_ativo}
                className="h-5 w-5 accent-marca"
              />
              Mostrar aviso ao fornecedor
            </label>
            <input
              name="aviso_chegada"
              maxLength={300}
              defaultValue={unidade.aviso_chegada ?? ""}
              placeholder="Chegar com 30 minutos de antecedência."
              aria-label="Texto do aviso"
              className="campo"
            />
            <span className="text-xs text-apagado">Aparece com o código, ao terminar o agendamento, e em Meus agendamentos.</span>
          </fieldset>
          <fieldset className="flex flex-col gap-3 rounded-lg border border-linha p-4 sm:col-span-2">
            <legend className="px-1 text-sm font-medium">Portaria e privacidade (LGPD)</legend>
            <label className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="checkbox" name="foto_obrigatoria" defaultChecked={unidade.foto_obrigatoria} className="h-5 w-5 accent-marca" />
              Exigir foto do motorista, entregador ou visitante na entrada
            </label>
            <label className="rotulo">
              Guardar fotos e dados pessoais por
              <select name="retencao_meses" defaultValue={String(unidade.retencao_meses)} className="campo">
                {[3, 6, 12, 24, 60].map((m) => (
                  <option key={m} value={m}>
                    {m} meses
                  </option>
                ))}
                {![3, 6, 12, 24, 60].includes(unidade.retencao_meses) && (
                  <option value={unidade.retencao_meses}>{unidade.retencao_meses} meses</option>
                )}
              </select>
              <span className="text-xs font-normal text-apagado">
                Depois disso, nome, telefone e foto são apagados automaticamente. Placas, horários e números continuam nos relatórios.
              </span>
            </label>
            <label className="rotulo">
              Aviso de privacidade
              <textarea
                name="aviso_privacidade"
                maxLength={600}
                rows={3}
                defaultValue={unidade.aviso_privacidade ?? ""}
                className="campo min-h-24 py-2"
              />
              <span className="text-xs font-normal text-apagado">Aparece no link de agendamento e na tela de entrada da portaria.</span>
            </label>
          </fieldset>
          <div className="sm:col-span-2">
            <BotaoEnviar>Salvar link e regras</BotaoEnviar>
          </div>
        </form>
      </Secao>

      {/* ------------------------------------------------------------ */}
      <Secao
        id="horario"
        titulo="Horário e capacidade"
        descricao="Quando o link aceita agendamentos e quantos caminhões podem ser atendidos ao mesmo tempo. A doca é escolhida pelo operador na hora de chamar o caminhão."
      >
        <form action={salvarHorarioUnidade} className="cartao flex flex-col gap-5 p-5">
          <input type="hidden" name="unidade_id" value={unidade.id} />
          {janelas.length === 0 && (
            <p className="rounded-lg bg-amber-100 px-4 py-3 text-sm font-semibold text-amber-900">
              Nenhum dia marcado: o link não oferece horários.
            </p>
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Dias e horários de agendamento</legend>
            <p className="text-xs text-apagado">
              Use o 2º turno para uma pausa (ex.: 07:00–11:30 e 13:00–17:00) ou para o turno da noite. Se o fim for menor que o
              início (ex.: 22:00 até 06:00), o turno vai até o dia seguinte.
            </p>
            <div className="overflow-x-auto">
              <div className="grid min-w-[560px] grid-cols-[auto_1fr_1fr_1fr_1fr] items-center gap-x-3 gap-y-2 text-sm">
                <span />
                <span className="text-xs font-semibold text-apagado">1º turno: início</span>
                <span className="text-xs font-semibold text-apagado">terminam até</span>
                <span className="text-xs font-semibold text-apagado">2º turno: início</span>
                <span className="text-xs font-semibold text-apagado">terminam até</span>
                {ORDEM_DIAS.map((dia) => {
                  const doDia = janelas
                    .filter((x) => x.dia_semana === dia)
                    .sort((a, b) => a.hora_inicio.localeCompare(b.hora_inicio));
                  const [j, j2] = doDia;
                  return (
                    <div key={dia} className="contents">
                      <label className="flex min-h-11 min-w-20 cursor-pointer items-center gap-2 text-[15px]">
                        <input type="checkbox" name={`dia_${dia}`} defaultChecked={!!j} className="h-5 w-5 accent-marca" />
                        {DIAS[dia]}
                      </label>
                      <input
                        type="time"
                        name={`inicio_${dia}`}
                        aria-label={`${DIAS[dia]}: início do 1º turno`}
                        defaultValue={j?.hora_inicio.slice(0, 5) ?? "07:00"}
                        className="campo min-w-0 font-mono"
                      />
                      <input
                        type="time"
                        name={`fim_${dia}`}
                        aria-label={`${DIAS[dia]}: fim do 1º turno`}
                        defaultValue={j?.hora_fim.slice(0, 5) ?? "17:00"}
                        className="campo min-w-0 font-mono"
                      />
                      <input
                        type="time"
                        name={`inicio2_${dia}`}
                        aria-label={`${DIAS[dia]}: início do 2º turno (opcional)`}
                        defaultValue={j2?.hora_inicio.slice(0, 5) ?? ""}
                        className="campo min-w-0 font-mono"
                      />
                      <input
                        type="time"
                        name={`fim2_${dia}`}
                        aria-label={`${DIAS[dia]}: fim do 2º turno (opcional)`}
                        defaultValue={j2?.hora_fim.slice(0, 5) ?? ""}
                        className="campo min-w-0 font-mono"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="rotulo">
              Horários a cada
              <select name="intervalo_slot_min" defaultValue={String(intervalo)} className="campo">
                {INTERVALOS.map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
                {!INTERVALOS.includes(intervalo) && <option value={intervalo}>{intervalo} min</option>}
              </select>
            </label>
            <label className="rotulo">
              Descargas ao mesmo tempo
              <input
                type="number"
                name="capacidade_descarga"
                min={0}
                max={200}
                defaultValue={unidade.capacidade_descarga ?? ""}
                placeholder={`Automático (${docasDescarga})`}
                className="campo font-mono"
              />
            </label>
            <label className="rotulo">
              Carregamentos ao mesmo tempo
              <input
                type="number"
                name="capacidade_carga"
                min={0}
                max={200}
                defaultValue={unidade.capacidade_carga ?? ""}
                placeholder={`Automático (${docasCarga})`}
                className="campo font-mono"
              />
            </label>
          </div>
          <p className="text-xs text-apagado">
            Vazio = automático: uma vaga por doca ativa que atende a operação. Use um número menor para limitar (ex.: equipe
            reduzida) ou 0 para não aceitar essa operação pelo link. O limite nunca passa do número de docas.
          </p>
          <div>
            <BotaoEnviar>Salvar horário e capacidade</BotaoEnviar>
          </div>
        </form>
      </Secao>

      {/* ------------------------------------------------------------ */}
      <Secao
        id="docas"
        titulo="Docas"
        descricao="Cada doca ativa soma uma vaga por horário. O operador escolhe a doca ao chamar o caminhão. Para tirar uma doca de uso, desative em vez de apagar: o histórico continua."
      >
        {docas.map((d) => (
          <article key={d.id} className={`cartao p-5 ${d.ativa ? "" : "opacity-75"}`}>
            <form action={salvarDoca} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="id" value={d.id} />
              <label className="rotulo min-w-40 flex-[2_1_180px]">
                Nome
                <input name="nome" required maxLength={60} defaultValue={d.nome} className="campo" />
              </label>
              <label className="rotulo min-w-40 flex-[1_1_160px]">
                Operação
                <select name="operacao" defaultValue={d.operacao} className="campo">
                  {OPERACOES.map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-h-12 items-center gap-2 text-[15px]">
                <input type="checkbox" name="ativa" defaultChecked={d.ativa} className="h-5 w-5 accent-marca" />
                Ativa
              </label>
              <BotaoEnviar classe="btn-claro min-h-12">Salvar</BotaoEnviar>
            </form>
          </article>
        ))}

        <form action={criarDocasEmMassa} className="cartao flex flex-col gap-3 p-5">
          <input type="hidden" name="unidade_id" value={unidade.id} />
          <div className="flex flex-col gap-1">
            <h3 className="font-semibold">Adicionar docas em massa</h3>
            <p className="text-sm text-apagado">
              Digite a quantidade e clique em adicionar. Os nomes serão criados em sequência, pulando os que já existem.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="rotulo w-40">
              Quantidade de docas
              <input
                type="number"
                name="quantidade"
                required
                min={1}
                max={200}
                step={1}
                inputMode="numeric"
                placeholder="Ex.: 10"
                className="campo font-mono"
              />
            </label>
            <label className="rotulo min-w-40 flex-[1_1_160px]">
              Operação
              <select name="operacao" defaultValue="recebimento" className="campo">
                {OPERACOES.map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <BotaoEnviar classe="btn-escuro min-h-12" pendente="Adicionando…">
              + Adicionar docas
            </BotaoEnviar>
          </div>
        </form>

        <form action={criarDoca} className="flex flex-wrap items-end gap-3 rounded-xl border border-dashed border-[#9CA3AF] p-5">
          <input type="hidden" name="unidade_id" value={unidade.id} />
          <label className="rotulo min-w-40 flex-[2_1_180px]">
            Nova doca
            <input name="nome" required maxLength={60} placeholder={`Doca ${docas.length + 1}`} className="campo" />
          </label>
          <label className="rotulo min-w-40 flex-[1_1_160px]">
            Operação
            <select name="operacao" defaultValue="recebimento" className="campo">
              {OPERACOES.map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <BotaoEnviar classe="btn-escuro min-h-12" pendente="Criando…">
            + Adicionar doca
          </BotaoEnviar>
        </form>
      </Secao>

      {/* ------------------------------------------------------------ */}
      <Secao
        id="tipos"
        titulo="Tipos de carga"
        descricao="Duração reservada = tempo base + minutos por palete × paletes (arredondada para cima em 5 min). Use só o tempo base para tempo fixo, ou só por palete. Desative um tipo para tirá-lo do link."
      >
        <div className="cartao flex flex-col divide-y divide-[#E2E8F0]">
          {tipos.length === 0 && <p className="p-5 text-apagado">Nenhum tipo cadastrado. Sem tipos, o link não funciona.</p>}
          {tipos.map((t) => (
            <form key={t.id} action={salvarTipo} className={`flex flex-wrap items-end gap-3 p-4 ${t.ativo ? "" : "opacity-75"}`}>
              <input type="hidden" name="id" value={t.id} />
              <label className="rotulo min-w-40 flex-[3_1_200px]">
                Nome
                <input name="nome" required maxLength={60} defaultValue={t.nome} className="campo" />
              </label>
              <label className="rotulo w-32">
                Tempo base (min)
                <input
                  type="number"
                  name="duracao_min"
                  required
                  min={5}
                  max={720}
                  step={5}
                  defaultValue={t.duracao_min}
                  className="campo font-mono"
                />
              </label>
              <label className="rotulo w-32">
                Min. por palete
                <input
                  type="number"
                  name="minutos_por_palete"
                  min={0}
                  max={60}
                  step={0.5}
                  defaultValue={Number(t.minutos_por_palete)}
                  className="campo font-mono"
                />
              </label>
              <span className="min-h-12 self-end py-3 text-xs text-apagado">{exemploTipo(t)}</span>
              <label className="flex min-h-12 items-center gap-2 text-[15px]">
                <input type="checkbox" name="ativo" defaultChecked={t.ativo} className="h-5 w-5 accent-marca" />
                Ativo
              </label>
              <BotaoEnviar classe="btn-claro min-h-12">Salvar</BotaoEnviar>
            </form>
          ))}
        </div>

        <form action={criarTipo} className="flex flex-wrap items-end gap-3 rounded-xl border border-dashed border-[#93C5FD] p-5">
          <input type="hidden" name="unidade_id" value={unidade.id} />
          <label className="rotulo min-w-40 flex-[3_1_200px]">
            Novo tipo de carga
            <input name="nome" required maxLength={60} placeholder="Ex.: Container 40 pés" className="campo" />
          </label>
          <label className="rotulo w-32">
            Tempo base (min)
            <input type="number" name="duracao_min" required min={5} max={720} step={5} defaultValue={60} className="campo font-mono" />
          </label>
          <label className="rotulo w-32">
            Min. por palete
            <input type="number" name="minutos_por_palete" min={0} max={60} step={0.5} defaultValue={0} className="campo font-mono" />
          </label>
          <BotaoEnviar classe="btn-escuro min-h-12" pendente="Criando…">
            + Adicionar tipo
          </BotaoEnviar>
        </form>
      </Secao>

      {/* ------------------------------------------------------------ */}
      <Secao
        id="bloqueios"
        titulo="Bloqueios"
        descricao="Bloquear uma doca tira uma vaga no período (ex.: manutenção). Bloquear a unidade inteira tira o período do link (ex.: feriado). Agendamentos já marcados não são cancelados."
      >
        <div className="flex flex-col gap-2">
          {bloqueios.length === 0 && <p className="cartao p-5 text-apagado">Nenhum bloqueio programado.</p>}
          {bloqueios.map((b) => (
            <div
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-linha p-4"
              style={{ backgroundImage: "repeating-linear-gradient(45deg, #EFF6FF 0 8px, #DBEAFE 8px 16px)" }}
            >
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold">
                  {b.docas?.nome ?? "Unidade inteira"}
                  {b.motivo ? ` · ${b.motivo}` : ""}
                </span>
                <span className="font-mono text-sm">
                  {quando(b.inicio)} → {quando(b.fim)}
                </span>
              </div>
              <form action={excluirBloqueio}>
                <input type="hidden" name="id" value={b.id} />
                <BotaoEnviar classe="btn border border-red-700 bg-white text-red-800 hover:bg-red-50" pendente="Removendo…">
                  Remover
                </BotaoEnviar>
              </form>
            </div>
          ))}
        </div>

        <form action={criarBloqueio} className="grid grid-cols-1 gap-3 rounded-xl border border-dashed border-[#93C5FD] p-5 sm:grid-cols-2">
          <input type="hidden" name="unidade_id" value={unidade.id} />
          <label className="rotulo">
            O que bloquear
            <select name="doca_id" defaultValue="" className="campo">
              <option value="">Unidade inteira (sem agendamentos)</option>
              {docas.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nome}
                </option>
              ))}
            </select>
          </label>
          <label className="rotulo">
            Motivo
            <input name="motivo" maxLength={120} placeholder="Ex.: Manutenção da niveladora" className="campo" />
          </label>
          <label className="rotulo">
            Início
            <input type="datetime-local" name="inicio" required className="campo font-mono" />
          </label>
          <label className="rotulo">
            Fim
            <input type="datetime-local" name="fim" required className="campo font-mono" />
          </label>
          <div className="sm:col-span-2">
            <BotaoEnviar classe="btn-escuro" pendente="Criando…">
              + Bloquear período
            </BotaoEnviar>
          </div>
        </form>
      </Secao>
      {/* ------------------------------------------------------------ */}
      <Secao
        id="equipe"
        titulo="Equipe"
        descricao="Quem acessa o painel. Administrador: tudo (aprova pedidos, agenda, cadastra contas). Planejador: cadastra os fornecedores dele e agenda para eles. Operador: chama o caminhão para a doca e libera a doca. Portaria: check-in e checkout. Fornecedores são convidados em Fornecedores."
      >
        <Equipe membros={membros} convites={convites} nomeEmpresa={nomeEmpresa} usuarioId={user?.id ?? ""} />
      </Secao>

      {/* ------------------------------------------------------------ */}
      <Secao
        id="motoristas"
        titulo="Motoristas cadastrados"
        descricao="Quem a portaria cadastrou pelo documento (RG ou CPF) no check-in: nas próximas entregas, basta digitar o documento para carregar nome e foto. Cadastro sem uso dentro do prazo de guarda é apagado automaticamente."
      >
        {motoristasTodos === null ? (
          <p className="cartao p-6 text-apagado">
            O cadastro de motoristas ainda não está ativo neste banco. Rode a migration 0028 no Supabase para ligar.
          </p>
        ) : (
          <>
            <form action="/painel/configuracoes#motoristas" className="flex gap-2" role="search">
              <label className="sr-only" htmlFor="motorista_q">
                Buscar motorista por nome ou documento
              </label>
              <input
                id="motorista_q"
                name="motorista_q"
                type="search"
                defaultValue={motorista_q ?? ""}
                placeholder="Buscar por nome ou documento"
                className="campo"
              />
              <button className="btn-escuro min-h-12">Buscar</button>
            </form>
            {motoristas.length === 0 ? (
              <p className="py-6 text-center text-apagado">
                {buscaMotorista
                  ? "Nenhum motorista encontrado para essa busca."
                  : "Nenhum motorista cadastrado ainda. O cadastro nasce no check-in, quando a portaria digita o documento."}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {motoristas.map((m) => (
                  <li key={m.id} className="cartao flex flex-wrap items-center gap-3 p-3">
                    {m.foto && urlsFotoMotorista.get(m.foto) ? (
                      <img
                        src={urlsFotoMotorista.get(m.foto)}
                        alt={`Foto de ${m.nome}`}
                        className="h-14 w-14 rounded-lg border border-linha object-cover"
                      />
                    ) : (
                      <span
                        className="flex h-14 w-14 items-center justify-center rounded-lg border border-dashed border-[#93C5FD] text-xl"
                        aria-hidden="true"
                      >
                        📷
                      </span>
                    )}
                    <div className="flex min-w-40 flex-1 flex-col">
                      <span className="font-semibold">{m.nome}</span>
                      <span className="text-sm text-apagado">
                        Documento <span className="font-mono">{mascararDocumento(m.documento)}</span> · última
                        apresentação em {quandoAno(m.ultima_utilizacao_em)}
                      </span>
                    </div>
                    <form action={salvarMotorista} className="flex items-end gap-2">
                      <input type="hidden" name="id" value={m.id} />
                      <label className="rotulo text-sm">
                        Corrigir nome
                        <input name="nome" defaultValue={m.nome} required maxLength={120} autoComplete="off" className="campo" />
                      </label>
                      <BotaoEnviar classe="btn-claro min-h-12" pendente="Salvando…">
                        Salvar
                      </BotaoEnviar>
                    </form>
                    <form action={excluirMotorista}>
                      <input type="hidden" name="id" value={m.id} />
                      <input type="hidden" name="nome" value={m.nome} />
                      <BotaoEnviar
                        classe="btn min-h-12 border border-red-300 bg-white text-red-800"
                        pendente="Excluindo…"
                      >
                        Excluir cadastro
                      </BotaoEnviar>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Secao>
    </main>
  );
}
