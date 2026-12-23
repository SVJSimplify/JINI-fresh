import { defineSyntaxTheme, defineTheme } from "@astryxdesign/core/theme";

/**
 * Jini's look, as a theme for Astryx (Meta's open-source design system, MIT).
 *
 * World: a lamp on a desk at night. Warm charcoal carries every surface, and there is little on it: one
 * column to read, one box to write in. The lamp's green is the one colour, kept for sending and for what is
 * alive right now. Headings and answers are set in a serif, everything one can press in a sans.
 * Method: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
 */
const text = "#f3f2ed";

export const jiniTheme = defineTheme({
  name: "jini",
  typography: {
    scale: { base: 14.5, ratio: 1.2 },
    body: { family: "Instrument Sans Variable", fallbacks: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif' },
    heading: { family: "Source Serif 4 Variable", fallbacks: 'Georgia, "Times New Roman", serif' },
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
      background: "#242422"
    }
  }),
  components: {
    "segmented-control-item": { selected: { backgroundColor: "#ffffff1f", color: text } },
    // Quiet, like the paper around it. Green is left for what is alive.
    button: { "variant:primary": { backgroundColor: text, color: "#1a1a19", ":hover": { backgroundColor: "#ffffff" } }, "variant:ghost": { color: "var(--color-text-secondary)", ":hover": { color: "var(--color-text-primary)" } } },
    toast: { base: { border: "1px solid #f5f3ea29" } }
  },
  tokens: {
    "--color-accent": "#4fcf6b",
    "--color-accent-muted": "#4ade6a22",
    "--color-on-accent": "#061005",
    "--color-text-accent": "#8fe39f",
    "--color-icon-accent": "#4ade6a",
    "--color-neutral": "#ffffff0f",
    "--color-background-body": "#1a1a19",
    "--color-background-surface": "#20201f",
    "--color-background-card": "#20201f",
    "--color-background-popover": "#30302e",
    "--color-background-muted": "#ffffff0a",
    "--color-background-inverted": "#363633",
    "--color-background-error-inverted": "#5a2118",
    "--color-overlay": "#0b0b0a9e",
    "--color-overlay-hover": "#ffffff0f",
    "--color-overlay-pressed": "#ffffff1c",
    "--color-text-primary": text,
    "--color-text-secondary": "#b1afa7",
    "--color-text-disabled": "#7d7b74",
    "--color-icon-primary": text,
    "--color-icon-secondary": "#a3a199",
    "--color-icon-disabled": "#66645e",
    "--color-border": "#f5f3ea17",
    "--color-border-emphasized": "#f5f3ea29",
    "--color-border-control": "#f5f3ea33",
    "--color-skeleton": "#272725",
    "--color-track": "#363633",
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
    "--radius-container": "14px",
    "--radius-chat": "18px"
  }
});
