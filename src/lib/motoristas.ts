/**
 * Cadastro de motoristas da portaria (migration 0028): nome, documento
 * (RG ou CPF) e foto salvos no check-in para as próximas entregas.
 * Sem imports de servidor: pode ser usado em Client Components.
 */

export type MotoristaCadastrado = {
  nome: string;
  /** Caminho da foto no bucket 'fotos' (null se o cadastro não tem foto) */
  foto: string | null;
  /** URL assinada temporária para mostrar a foto na tela */
  fotoUrl: string | null;
  /** ISO da última vez que o motorista se apresentou */
  ultimaUtilizacao: string;
};

/** Só os dígitos do documento (RG ou CPF), como o banco guarda. */
export function soDigitos(s: string): string {
  return s.replace(/\D/g, "");
}

/** Documento mascarado para listas: 3 primeiros e 2 últimos dígitos. */
export function mascararDocumento(documento: string): string {
  const d = soDigitos(documento);
  if (d.length <= 5) return "•".repeat(d.length);
  return `${d.slice(0, 3)}.${"•".repeat(Math.max(d.length - 5, 3))}-${d.slice(-2)}`;
}
