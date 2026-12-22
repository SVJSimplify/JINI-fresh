import { defineSyntaxTheme, defineTheme } from "@astryxdesign/core/theme";

/**
 * Jini's look, as a theme for Astryx (Meta's open-source design system, MIT).
 *
 * World: a lamp on a desk at night. Charcoal carries every surface. The lamp's neon is the one
 * accent, kept for the main action, what is selected and what is alive right now.
 * Method: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
 */
const text = "#ecefec";
const flame = "#39ff14";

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
      background: "#0b0c0c"
    }
  }),
  components: {
    "segmented-control-item": { selected: { backgroundColor: "#ffffff1f", color: text } },
    button: { "variant:ghost": { color: "var(--color-text-secondary)", ":hover": { color: "var(--color-text-primary)" } } },
    toast: { base: { border: "1px solid #e6f2e626" } }
  },
  tokens: {
    "--color-accent": flame,
    "--color-accent-muted": "#39ff141f",
    "--color-on-accent": "#061005",
    "--color-text-accent": "#7dff63",
    "--color-icon-accent": flame,
    "--color-neutral": "#ffffff0f",
    "--color-background-body": "#0c0d0d",
    "--color-background-surface": "#131515",
    "--color-background-card": "#131515",
    "--color-background-popover": "#1b1e1d",
    "--color-background-muted": "#ffffff0a",
    "--color-background-inverted": "#252a28",
    "--color-background-error-inverted": "#5a2118",
    "--color-overlay": "#050606b8",
    "--color-overlay-hover": "#ffffff0d",
    "--color-overlay-pressed": "#ffffff17",
    "--color-text-primary": text,
    "--color-text-secondary": "#a4aba5",
    "--color-text-disabled": "#686f69",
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
    "--radius-element": "10px",
    "--radius-container": "16px",
    "--radius-chat": "18px"
  }
});
