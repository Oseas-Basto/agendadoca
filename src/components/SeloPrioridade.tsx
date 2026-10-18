/** Selo de carga prioritária (só aparece quando a carga é prioritária). */
export function SeloPrioridade({ prioritaria }: { prioritaria?: boolean | null }) {
  if (!prioritaria) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-700 px-2.5 py-1 text-xs font-bold text-white">
      <span aria-hidden>!</span> Prioridade
    </span>
  );
}
