export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: { extend: {
    fontFamily: { nunito: ["Nunito", "sans-serif"] },
    boxShadow: {
      soft: "0 18px 50px rgba(43,48,58,.08)",
      tray: "0 12px 28px rgba(43,48,58,.07), inset 0 1px 0 rgba(255,255,255,.85)"
    }
  }},
  plugins: []
};