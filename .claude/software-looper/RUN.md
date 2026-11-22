# Software looper ledger

## Round 1
Scope: six features plus integration on feat/jarvis-v2.

| Feature | Modules |
|---|---|
| Browser control | packages/core/src/browser.ts, apps/browser-extension |
| Desktop automation | packages/core/src/desktop.ts |
| Capability install | packages/core/src/capabilities.ts |
| Phone pairing and relay | packages/core/src/pairing.ts, cloudflare/relay, Android pairing |
| UI extensions | packages/core/src/extensions.ts, desktop Extensions screen |
| Desktop redesign | apps/desktop |

Integration: index exports, JiniEvent additions, orchestrator wiring (desktop launch, browser navigate, capability install, extension generation), server methods and relay handler, local fonts, Tauri resources (npm, extension), CI extension job and feat/jarvis-v2 prerelease.

Status: see CI results below.
