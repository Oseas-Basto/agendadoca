"use client";

import { useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { ErroNota, formatarDoc, formatarMoeda, formatarPeso, lerXmlNFe, type DadosNota, type NotaAnexada } from "@/lib/nfe";

const BUCKET = "notas-fiscais";
const TAMANHO_MAX = 10 * 1024 * 1024;
const MAX_NOTAS = 30;

export type ItemUpload = {
  id: string;
  nomeArquivo: string | null;
  tipo: "xml" | "pdf" | "manual";
  estado: "enviando" | "pronto" | "erro";
  erro?: string;
  caminho?: string;
  dados?: DadosNota;
  numeroManual: string;
};

/** Converte a lista da tela no formato que a função de agendar recebe. */
export function notasParaEnvio(itens: ItemUpload[]): NotaAnexada[] {
  return itens
    .filter((i) => i.estado === "pronto")
    .map((i) => ({
      ...(i.dados ?? {}),
      numero: i.dados?.numero ?? (i.tipo === "manual" ? i.numeroManual.trim() || null : null),
      arquivo_path: i.caminho ?? null,
      arquivo_tipo: i.tipo === "manual" ? null : i.tipo,
      arquivo_nome: i.nomeArquivo,
    }));
}

/** Mensagem de bloqueio, se houver nota pendente ou sem número. */
export function problemaNasNotas(itens: ItemUpload[]): string | null {
  if (itens.some((i) => i.estado === "enviando")) return "Aguarde o envio das notas terminar.";
  if (itens.some((i) => i.estado === "erro")) return "Remova as notas com erro antes de continuar.";
  if (itens.some((i) => i.tipo === "manual" && !i.numeroManual.trim())) return "Informe o número das notas digitadas.";
  return null;
}

type Props = { empresaId: string; fornecedorId: string; itens: ItemUpload[]; onChange: (f: (atual: ItemUpload[]) => ItemUpload[]) => void };

export function NotasUpload({ empresaId, fornecedorId, itens, onChange }: Props) {
  const supabase = useMemo(() => createClient(), []);
  const entrada = useRef<HTMLInputElement>(null);
  const [arrastando, setArrastando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const atualizar = (id: string, parcial: Partial<ItemUpload>) =>
    onChange((lista) => lista.map((i) => (i.id === id ? { ...i, ...parcial } : i)));

  async function processar(arquivo: File) {
    const id = crypto.randomUUID();
    const ext = arquivo.name.toLowerCase().endsWith(".pdf") ? "pdf" : arquivo.name.toLowerCase().endsWith(".xml") ? "xml" : null;
    const base: ItemUpload = { id, nomeArquivo: arquivo.name, tipo: ext ?? "pdf", estado: "enviando", numeroManual: "" };

    if (!ext) {
      onChange((l) => [...l, { ...base, estado: "erro", erro: "Envie o XML da NF-e ou o PDF da DANFE." }]);
      return;
    }
    if (arquivo.size > TAMANHO_MAX) {
      onChange((l) => [...l, { ...base, estado: "erro", erro: "Arquivo maior que 10 MB." }]);
      return;
    }

    // XML: lê os dados antes de enviar, para mostrar na hora
    let dados: DadosNota | undefined;
    if (ext === "xml") {
      try {
        dados = lerXmlNFe(await arquivo.text());
      } catch (e) {
        const msg = e instanceof ErroNota ? e.message : "Não foi possível ler o XML.";
        onChange((l) => [...l, { ...base, estado: "erro", erro: msg }]);
        return;
      }
      const repetida = dados.chave && itens.some((i) => i.dados?.chave === dados!.chave);
      if (repetida) {
        setAviso(`A nota ${dados.numero ?? ""} já foi adicionada.`);
        return;
      }
    }

    onChange((l) => [...l, { ...base, dados }]);

    const caminho = `${empresaId}/${fornecedorId}/${id}.${ext}`;
    const { error } = await supabase.storage.from(BUCKET).upload(caminho, arquivo, {
      contentType: ext === "xml" ? "application/xml" : "application/pdf",
      upsert: false,
    });
    if (error) {
      atualizar(id, { estado: "erro", erro: "Não foi possível enviar o arquivo. Tente de novo." });
      return;
    }
    atualizar(id, { estado: "pronto", caminho });
  }

  function receber(arquivos: FileList | null) {
    setAviso(null);
    if (!arquivos) return;
    const lista = Array.from(arquivos);
    if (itens.length + lista.length > MAX_NOTAS) {
      setAviso(`No máximo ${MAX_NOTAS} notas por agendamento.`);
      return;
    }
    lista.forEach((a) => void processar(a));
  }

  function adicionarManual() {
    setAviso(null);
    onChange((l) => [...l, { id: crypto.randomUUID(), nomeArquivo: null, tipo: "manual", estado: "pronto", numeroManual: "" }]);
  }

  const remover = (id: string) => onChange((l) => l.filter((i) => i.id !== id));

  return (
    <section className="flex flex-col gap-3" aria-label="Notas fiscais">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">Notas fiscais</span>
        <span className="text-xs text-apagado">opcional · pode anexar depois</span>
      </div>

      <button
        type="button"
        onClick={() => entrada.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setArrastando(true);
        }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastando(false);
          receber(e.dataTransfer.files);
        }}
        className={`flex min-h-24 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-5 text-center ${
          arrastando ? "border-marca bg-marca-claro" : "border-[#BCC9D4] bg-white hover:border-marca"
        }`}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-marca">
          <path d="M12 16V4M6 10l6-6 6 6" />
          <path d="M4 20h16" />
        </svg>
        <span className="font-semibold">Anexar XML ou PDF da nota</span>
        <span className="text-xs text-apagado">XML: dados e pedido lidos na hora · PDF: fica anexado · até 10 MB cada</span>
      </button>
      <input
        ref={entrada}
        type="file"
        accept=".xml,.pdf,application/xml,text/xml,application/pdf"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          receber(e.target.files);
          e.target.value = "";
        }}
      />

      {itens.map((i) => (
        <div key={i.id} className={`cartao flex flex-col gap-2 p-3 ${i.estado === "erro" ? "border-red-300 bg-red-50" : ""}`}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-semibold">
                {i.dados?.numero
                  ? `NF ${i.dados.numero}${i.dados.serie ? ` · série ${i.dados.serie}` : ""}`
                  : i.tipo === "manual"
                    ? "Nota sem arquivo"
                    : i.nomeArquivo}
              </span>
              <span className="text-xs text-apagado">
                {i.estado === "enviando"
                  ? "Enviando…"
                  : i.estado === "erro"
                    ? i.erro
                    : i.tipo === "xml"
                      ? "XML lido e enviado"
                      : i.tipo === "pdf"
                        ? "PDF anexado"
                        : "Informe o número"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => remover(i.id)}
              aria-label="Remover nota"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-apagado hover:bg-chao"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {i.dados && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <div className="col-span-2">
                <dt className="sr-only">Emitente</dt>
                <dd className="truncate text-[#3E4C55]">
                  {i.dados.emitente_nome ?? "—"} · {formatarDoc(i.dados.emitente_cnpj)}
                </dd>
              </div>
              {i.dados.pedidos.length > 0 && (
                <div className="col-span-2">
                  <dt className="inline text-apagado">{i.dados.pedidos.length === 1 ? "Pedido: " : "Pedidos: "}</dt>
                  <dd className="inline font-mono font-semibold">{i.dados.pedidos.join(", ")}</dd>
                </div>
              )}
              <div>
                <dt className="inline text-apagado">Valor: </dt>
                <dd className="inline font-semibold">{formatarMoeda(i.dados.valor_total)}</dd>
              </div>
              <div>
                <dt className="inline text-apagado">Itens: </dt>
                <dd className="inline font-semibold">{i.dados.itens.length}</dd>
              </div>
              <div>
                <dt className="inline text-apagado">Peso bruto: </dt>
                <dd className="inline font-semibold">{formatarPeso(i.dados.peso_bruto_kg)}</dd>
              </div>
              <div>
                <dt className="inline text-apagado">Volumes: </dt>
                <dd className="inline font-semibold">
                  {i.dados.volumes ?? "—"}
                  {i.dados.especie ? ` ${i.dados.especie.toLowerCase()}` : ""}
                </dd>
              </div>
            </dl>
          )}

          {i.tipo === "manual" && (
            <label className="rotulo text-xs">
              Número da nota
              <input
                className="campo min-h-11 font-mono"
                inputMode="numeric"
                value={i.numeroManual}
                onChange={(e) => atualizar(i.id, { numeroManual: e.target.value.slice(0, 20) })}
              />
            </label>
          )}
        </div>
      ))}

      <button
        type="button"
        onClick={adicionarManual}
        className="self-start text-sm font-semibold text-marca underline-offset-2 hover:underline"
      >
        + Informar número sem arquivo
      </button>

      {aviso && (
        <p role="status" className="text-sm font-semibold text-amber-900">
          {aviso}
        </p>
      )}
    </section>
  );
}
