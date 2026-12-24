import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Mesma paleta azul da CodeLabel
        ink: "#172033",
        chao: "#EEF3F9",
        linha: "#D9E2EF",
        apagado: "#667085",
        noite: "#172033",
        aco: "#2563EB",
        nevoa: "#0369A1",
        gelo: "#BFDBFE",
        ceu: "#EFF6FF",
        cinza: "#EEF3F9",
        marca: { DEFAULT: "#2563EB", escuro: "#1D4ED8", claro: "#EFF6FF" },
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
