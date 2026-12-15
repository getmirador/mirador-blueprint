// Mirador's look as its theme message gives it to a plugin's view, light or dark as ?theme= says.
(() => {
  const theme = new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light";
  const palette = {
    light: { bg: "#ffffff", panel: "#ffffff", "panel-2": "#f6f6f8", border: "#e7e7eb", text: "#1a1b20", muted: "#62656e", faint: "#9a9ca4", accent: "#5b5bd6", "accent-text": "#ffffff", "accent-soft": "#efeffc", danger: "#d93d42", ok: "#2e9e6b", warn: "#c4751f", "code-bg": "#f6f6f8" },
    dark: { bg: "#121317", panel: "#15161a", "panel-2": "#1c1d22", border: "#25262c", text: "#e4e5e9", muted: "#8d909a", faint: "#62656e", accent: "#7272ea", "accent-text": "#ffffff", "accent-soft": "#202040", danger: "#ec5d62", ok: "#3fb57f", warn: "#eba24a", "code-bg": "#1c1d22" },
  }[theme];
  const variables = Object.entries(palette).map(([name, value]) => `--mirador-${name}:${value}`);
  variables.push(`--mirador-font:-apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", sans-serif`);
  variables.push(`--mirador-mono:ui-monospace, "SF Mono", Menlo, monospace`, `--mirador-font-scale:1`);
  document.getElementById("mirador-theme").textContent = `:root{color-scheme:${theme} !important;${variables.join(";")}}`;
})();
