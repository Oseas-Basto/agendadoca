import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#29353C",
        chao: "#EDF3F9",
        linha: "#D3DCE4",
        apagado: "#52606C",
        // Paleta da página inicial
        noite: "#29353C",
        aco: "#44576D",
        nevoa: "#768A96",
        gelo: "#AAC7D8",
        ceu: "#DFEBF6",
        cinza: "#E6E6E6",
        marca: { DEFAULT: "#44576D", escuro: "#29353C", claro: "#DFEBF6" },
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
