import type { Papel } from "./papel";

/** Nomes e descrições dos papéis para a interface. Módulo sem imports de servidor:
    Client Components podem importar daqui sem puxar `next/headers` (via `./papel`). */
export const NOMES_PAPEL: Record<Papel, string> = {
  admin: "Administrador",
  planejador: "Planejador de materiais",
  operador: "Operador (conferente de cargas)",
  portaria: "Portaria",
  fiscal: "Fiscal",
  assistente: "Assistente de recebimento (MIGO)",
};

/** O que cada papel pode fazer, em uma frase — mostrado ao escolher o papel. */
export const DESCRICOES_PAPEL: Record<Papel, string> = {
  admin: "Tudo: aprova pedidos, agenda, cadastra contas e altera as configurações.",
  planejador: "Cadastra os fornecedores dele e agenda para eles.",
  operador: "Chama o caminhão para a doca, libera a doca e confere os documentos.",
  portaria: "Check-in e check-out na portaria.",
  fiscal: "Confere os documentos e a NF no recebimento.",
  assistente: "Trabalha no recebimento (MIGO).",
};
