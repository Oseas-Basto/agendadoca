import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#15171A",
        chao: "#F3F4F1",
        linha: "#DCDFDA",
        apagado: "#5B6168",
        marca: { DEFAULT: "#C2410C", escuro: "#9A3412", claro: "#FFF7ED" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
