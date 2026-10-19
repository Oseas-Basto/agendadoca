/** Mensagem amigável para um erro do banco (regras do AgendaDoca vêm com texto pronto). */
export function traduzirErroDb({ message: msg, code }: { message: string; code?: string }): string {
  if (code?.startsWith("AD")) return msg;
  const permissao = msg.match(/Sem permissão: (.+)/);
  if (permissao) return permissao[1].charAt(0).toUpperCase() + permissao[1].slice(1);
  if (msg.includes("row-level security")) return "Seu usuário não tem permissão para essa ação.";
  if (msg.includes("Mudança de status inválida")) return "Esse agendamento mudou de situação. Atualize a página.";
  if (code === "P0001") return msg;
  return "Não foi possível salvar. Tente de novo.";
}
