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
        // Paleta da página inicial
        noite: "#29353C",
        aco: "#44576D",
        nevoa: "#768A96",
        gelo: "#AAC7D8",
        ceu: "#DFEBF6",
        cinza: "#E6E6E6",
        marca: { DEFAULT: "#C2410C", escuro: "#9A3412", claro: "#FFF7ED" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
