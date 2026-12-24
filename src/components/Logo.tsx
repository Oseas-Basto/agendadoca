export function Logo({ tamanho = 32, classe = "fundo-marca" }: { tamanho?: number; classe?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-lg ${classe}`}
      style={{ width: tamanho, height: tamanho }}
    >
      <svg
        width={tamanho * 0.56}
        height={tamanho * 0.56}
        viewBox="0 0 24 24"
        fill="none"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 21V9l9-6 9 6v12" />
        <path d="M7 21v-7h10v7" />
        <path d="M7 17h10" />
      </svg>
    </span>
  );
}
