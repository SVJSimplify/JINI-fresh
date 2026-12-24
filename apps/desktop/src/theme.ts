import { defineSyntaxTheme, defineTheme } from "@astryxdesign/core/theme";

/**
 * Jini's look, as a theme for Astryx (Meta's open-source design system, MIT).
 *
 * World: a lamp on a desk at night. Warm charcoal carries every surface, and there is little on it: one
 * column to read, one box to write in. The lamp's green is the one colour, kept for sending and for what is
 * alive right now. Headings and answers are set in a serif, everything one can press in a sans.
 * Method: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
 */
const text = "var(--ink)";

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
      background: "color-mix(in srgb, var(--ink) 4.6%, var(--ground))"
    }
  }),
  components: {
    "segmented-control-item": { selected: { backgroundColor: "color-mix(in srgb, var(--ink) 12.2%, transparent)", color: "var(--ink)" } },
    // Quiet, like the paper around it. Green is left for what is alive.
    button: { "variant:primary": { backgroundColor: "var(--ink)", color: "var(--ground)", ":hover": { backgroundColor: "var(--ink)" } }, "variant:ghost": { color: "var(--color-text-secondary)", ":hover": { color: "var(--color-text-primary)" } } },
    toast: { base: { border: "1px solid color-mix(in srgb, var(--ink) 16.1%, transparent)" } }
  },
  tokens: {
    "--color-accent": "var(--flame-deep)",
    "--color-accent-muted": "color-mix(in srgb, var(--flame) 13.3%, transparent)",
    "--color-on-accent": "var(--on-flame)",
    "--color-text-accent": "var(--flame-text)",
    "--color-icon-accent": "var(--flame)",
    "--color-neutral": "color-mix(in srgb, var(--ink) 5.9%, transparent)",
    "--color-background-body": "var(--ground)",
    "--color-background-surface": "color-mix(in srgb, var(--ink) 4%, var(--ground))",
    "--color-background-card": "color-mix(in srgb, var(--ink) 4%, var(--ground))",
    "--color-background-popover": "color-mix(in srgb, var(--ink) 10.1%, var(--ground))",
    "--color-background-muted": "color-mix(in srgb, var(--ink) 3.9%, transparent)",
    "--color-background-inverted": "var(--note)",
    "--color-background-error-inverted": "#5a2118",
    "--color-overlay": "#0b0b0a9e",
    "--color-overlay-hover": "color-mix(in srgb, var(--ink) 5.9%, transparent)",
    "--color-overlay-pressed": "color-mix(in srgb, var(--ink) 11%, transparent)",
    "--color-text-primary": "var(--ink)",
    "--color-text-secondary": "color-mix(in srgb, var(--ink) 69.6%, var(--ground))",
    "--color-text-disabled": "color-mix(in srgb, var(--ink) 45.6%, var(--ground))",
    "--color-icon-primary": "var(--ink)",
    "--color-icon-secondary": "color-mix(in srgb, var(--ink) 63.1%, var(--ground))",
    "--color-icon-disabled": "color-mix(in srgb, var(--ink) 35%, var(--ground))",
    "--color-border": "color-mix(in srgb, var(--ink) 9%, transparent)",
    "--color-border-emphasized": "color-mix(in srgb, var(--ink) 16.1%, transparent)",
    "--color-border-control": "color-mix(in srgb, var(--ink) 20%, transparent)",
    "--color-skeleton": "color-mix(in srgb, var(--ink) 6%, var(--ground))",
    "--color-track": "color-mix(in srgb, var(--ink) 12.9%, var(--ground))",
    "--color-success": "#4cc38a",
    "--color-success-muted": "#4cc38a26",
    "--color-warning": "#e3b04b",
    "--color-warning-muted": "#e3b04b26",
    "--color-error": "#f0705a",
    "--color-error-muted": "#f0705a26",
    "--color-on-error": "#1a0704",
    "--color-text-green": "var(--green-text)",
    "--color-text-yellow": "var(--amber-text)",
    "--color-text-red": "var(--red-text)",
    "--radius-inner": "calc(6px * var(--round))",
    "--radius-element": "calc(8px * var(--round))",
    "--radius-container": "calc(14px * var(--round))",
    "--radius-chat": "calc(18px * var(--round))"
  }
});
