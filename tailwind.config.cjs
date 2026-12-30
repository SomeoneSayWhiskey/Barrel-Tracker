/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./app/**/*.{html,js}"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "sans-serif"],
        display: ["Cinzel", "serif"],
        mono: ["JetBrains Mono", "monospace"]
      },
      colors: {
        oak: {
          950: "#0c0a09",
          900: "#161311",
          850: "#1e1916",
          800: "#27201c",
          700: "#382e28",
          600: "#4d3f36"
        },
        amber: {
          450: "#f59e0b",
          550: "#d97706"
        }
      }
    }
  },
  safelist: [
    "bg-emerald-950/95",
    "border-emerald-500/50",
    "text-emerald-200",
    "bg-rose-950/95",
    "border-rose-500/50",
    "text-rose-200",
    "bg-oak-900/95",
    "border-amber-500/40",
    "text-amber-100",
    "border-rose-500",
    "text-rose-200",
    "border-emerald-500",
    "text-emerald-200",
    "border-amber-600",
    "text-amber-100"
  ],
  plugins: []
};
