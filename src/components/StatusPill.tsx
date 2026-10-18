import { STATUS_INFO, type Status } from "@/lib/tipos";

export function StatusPill({ status, atrasado = false }: { status: Status; atrasado?: boolean }) {
  if (atrasado) {
    return <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-900">Atrasado</span>;
  }
  const info = STATUS_INFO[status];
  return <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${info.classe}`}>{info.rotulo}</span>;
}
