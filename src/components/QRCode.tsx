import { caminhoSvgQR, gerarQR } from "@/lib/qrcode";

/** QR code em SVG (desenhado no servidor, sem biblioteca externa). */
export function QRCode({ texto, tamanho = 200, titulo }: { texto: string; tamanho?: number; titulo?: string }) {
  const { lado, d } = caminhoSvgQR(gerarQR(texto));
  return (
    <svg
      width={tamanho}
      height={tamanho}
      viewBox={`0 0 ${lado} ${lado}`}
      role="img"
      aria-label={titulo ?? `QR code ${texto}`}
      shapeRendering="crispEdges"
      className="rounded-lg bg-white"
    >
      <rect width={lado} height={lado} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
