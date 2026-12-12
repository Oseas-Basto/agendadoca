"use client";

import { useActionState } from "react";
import { enviarCodigo, validarCodigo, type EstadoEnvio, type EstadoValidacao } from "./actions";

type Props = {
  token: string;
  empresaNome: string;
  fornecedorNome: string;
  emailMascarado: string;
};

/**
 * Tela do link permanente: pede o código por e-mail e entra digitando o
 * código. O código vale até o fim do dia e pode ser reutilizado nos
 * acessos daquele dia, então o campo de código fica sempre visível —
 * quem já recebeu o código hoje entra direto.
 */
export function AcessoFornecedor({ token, empresaNome, fornecedorNome, emailMascarado }: Props) {
  const [envio, acaoEnviar, enviando] = useActionState<EstadoEnvio, FormData>(enviarCodigo, {});
  const [validacao, acaoValidar, validando] = useActionState<EstadoValidacao, FormData>(validarCodigo, {});

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Agende sua entrega em {empresaNome}</h1>
        <p className="text-[#3E4C55]">
          Acesso de <b>{fornecedorNome}</b>. Para entrar, peça o código de acesso: ele chega no e-mail cadastrado (
          <b>{emailMascarado}</b>), vale até o fim do dia de hoje e pode ser usado quantas vezes você precisar entrar
          hoje.
        </p>
      </div>

      <form action={acaoEnviar} className="cartao flex flex-col gap-3 p-5">
        <input type="hidden" name="token" value={token} />
        <button type="submit" disabled={enviando} className="btn-escuro min-h-12 text-base">
          {enviando ? "Enviando…" : "Enviar código para meu e-mail"}
        </button>
        {envio.enviadoPara && (
          <p role="status" className="rounded-lg bg-green-50 p-3 text-sm font-semibold text-green-900">
            Código enviado para {envio.enviadoPara}. Confira sua caixa de entrada (e o spam) e digite o código abaixo.
          </p>
        )}
        {envio.erro && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
            {envio.erro}
          </p>
        )}
      </form>

      <form action={acaoValidar} className="cartao flex flex-col gap-4 p-5">
        <input type="hidden" name="token" value={token} />
        <label className="rotulo">
          Código de acesso
          <input
            name="codigo"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            placeholder="000000"
            className="campo text-center font-mono text-2xl tracking-[0.4em]"
          />
        </label>
        {validacao.erro && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-800">
            {validacao.erro}
          </p>
        )}
        <button type="submit" disabled={validando} className="btn-marca min-h-12 text-base">
          {validando ? "Entrando…" : "Entrar"}
        </button>
        <p className="text-sm text-apagado">
          Não recebeu ou o código venceu? Toque em “Enviar código” acima para receber um novo. Se o e-mail cadastrado
          estiver errado, fale com o armazém.
        </p>
      </form>
    </main>
  );
}
