import { defineSyntaxTheme, defineTheme } from "@astryxdesign/core/theme";

/**
 * Jini's look, as a theme for Astryx (Meta's open-source design system, MIT).
 *
 * World: a lamp on a desk at night. Charcoal carries every surface. The lamp's neon is the one
 * loud colour, kept for the lamp itself and what is alive right now. Buttons are light and plain.
 * Method: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
 */
const text = "#ecefec";

export const jiniTheme = defineTheme({
  name: "jini",
  typography: {
    scale: { base: 14, ratio: 1.2 },
    body: { family: "Instrument Sans Variable", fallbacks: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif' },
    heading: { family: "Instrument Sans Variable", fallbacks: '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif' },
    code: { family: "JetBrains Mono", fallbacks: '"Cascadia Mono", Consolas, monospace' }
  },
  syntax: defineSyntaxTheme({
    name: "jini",
    tokens: {
      keyword: "#9dff86",
      string: "#d6e6a0",
      comment: "#7d857e",
      number: "#e9c46a",
      function: "#a9d8ff",
      type: "#9dff86",
      variable: text,
      operator: "#a7aea8",
      constant: "#e9c46a",
      tag: "#f3a58f",
      attribute: "#e9c46a",
      property: "#a9d8ff",
      punctuation: "#8d958e",
      background: "#111312"
    }
  }),
  components: {
    "segmented-control-item": { selected: { backgroundColor: "#ffffff1f", color: text } },
    // Quiet, like the paper around it. Green is left for what is alive.
    button: { "variant:primary": { backgroundColor: text, color: "#151716", ":hover": { backgroundColor: "#ffffff" } }, "variant:ghost": { color: "var(--color-text-secondary)", ":hover": { color: "var(--color-text-primary)" } } },
    toast: { base: { border: "1px solid #e6f2e626" } }
  },
  tokens: {
    "--color-accent": "#4ade6a",
    "--color-accent-muted": "#4ade6a22",
    "--color-on-accent": "#061005",
    "--color-text-accent": "#8fe39f",
    "--color-icon-accent": "#4ade6a",
    "--color-neutral": "#ffffff0f",
    "--color-background-body": "#161817",
    "--color-background-surface": "#1c1f1d",
    "--color-background-card": "#1c1f1d",
    "--color-background-popover": "#232725",
    "--color-background-muted": "#ffffff0a",
    "--color-background-inverted": "#2a2f2c",
    "--color-background-error-inverted": "#5a2118",
    "--color-overlay": "#050606b8",
    "--color-overlay-hover": "#ffffff0d",
    "--color-overlay-pressed": "#ffffff17",
    "--color-text-primary": text,
    "--color-text-secondary": "#abb1ac",
    "--color-text-disabled": "#757c77",
    "--color-icon-primary": text,
    "--color-icon-secondary": "#8f9790",
    "--color-icon-disabled": "#5b625c",
    "--color-border": "#e6f2e614",
    "--color-border-emphasized": "#e6f2e626",
    "--color-border-control": "#e6f2e633",
    "--color-skeleton": "#232726",
    "--color-track": "#2b302e",
    "--color-success": "#4cc38a",
    "--color-success-muted": "#4cc38a26",
    "--color-warning": "#e3b04b",
    "--color-warning-muted": "#e3b04b26",
    "--color-error": "#f0705a",
    "--color-error-muted": "#f0705a26",
    "--color-on-error": "#1a0704",
    "--color-text-green": "#7ddcab",
    "--color-text-yellow": "#f0cb7a",
    "--color-text-red": "#ff9e8c",
    "--radius-inner": "6px",
    "--radius-element": "8px",
    "--radius-container": "12px",
    "--radius-chat": "18px"
  }
});
