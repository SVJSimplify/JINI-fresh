# Futuristic UI spec (desktop)

Scope: apps/desktop/src/styles.css, apps/desktop/src/screens/settings.css, apps/desktop/src/components/Orb.tsx (color only). Class names, DOM and props unchanged.

## Tokens (:root)
color-scheme dark; --bg #0c0b09; --bg2 #151410; --panel #171612; --surface-2 #1f1d18; --line rgba(198,255,61,.28); --line-soft rgba(236,233,225,.10); --accent #c6ff3d; --accent-ink #0c0b09; --accent-dim #5d7a1c; --signal #ff5a1f; --warn #ff8a3d; --text #ece9e1; --dim #a8b3bc; --faint #7d8790; --core-a #eeffc2; --core-b #c6ff3d.
Aliases: --cyan:var(--accent), --cyan-dim:var(--accent-dim), --amber:var(--signal), --red:var(--signal).

## Fonts
Display: Bahnschrift, DIN Alternate, Arial Narrow, Segoe UI, sans-serif. Mono: JetBrains Mono, Cascadia Mono, Consolas, monospace. No Google Fonts.
Brand 18px 700 letter-spacing .32em, no text-shadow. Section headers mono 12px uppercase letter-spacing .2em.

## Shape
Radius 0 everywhere (max 2px on focus rings). Hairlines --line-soft; --line only on active/focus edges. Keep .br corner brackets (12px, 2px; accent, approval uses signal). Panels solid --panel. No glow box-shadow, drop-shadow or backdrop-filter.

## Components
- Orb: rgba(57,213,255) replaced by var(--accent)/color-mix; listening uses --signal.
- Nav: inactive mono --dim, no border; active 2px --accent left bar, 6% lime tint, label --accent.
- Status: 6px square; connected --accent, connecting --warn static, unauthorized --signal.
- Transcript: 2px left rule (YOU --text, JINI --accent, SYS --signal), solid --panel.
- Settings: .seg-btn.on fills --accent with --accent-ink text; .save-btn.saved uses --accent; inputs square, --line-soft border, --accent focus border.
- Approval: scrim rgba(12,11,9,.92), no blur; card --surface-2 with 1px --signal border; .ap-top mono 12px --signal; .btn.go fills --signal with dark ink; .btn.deny 1px --signal outline.

## Motion
Entrance only: opacity + translateY 6px, 200-300ms, cubic-bezier(.2,.7,.2,1). Removed: sweep, spin on .r1-.r5, breathe on .glow, ping on .pulse, blink on .conn.connecting. Kept: JS waveform redraw. prefers-reduced-motion block kept.

## Acceptance
1. No 57,213,255 / 39d5ff / 7dffb0 in the three files.
2. No backdrop-filter or drop-shadow; box-shadow only on focus rings.
3. No border-radius above 2px.
4. Only the waveform redraw loops.
5. Class names unchanged (old selectors still present in styles.css).
