# Desktop JARVIS-style redesign (apps/desktop)

Original design in the spirit of a holographic HUD. No third-party names, logos or assets.

## Tokens (:root in styles.css)
| Token | Value | Use |
|---|---|---|
| --bg | #04070d | page |
| --panel | rgba(10,30,45,.55) | translucent panels |
| --cyan | #39d5ff | primary lines, text accents |
| --cyan-dim | #1c6f8a | decorative lines |
| --amber | #ffb347 | alerts, approvals, controlled risk |
| --red | #ff4d5e | critical only (critical risk, destructive, failures) |
| --text | #cfefff | body |
| --dim | #8db6c6 | secondary text (AA on bg) |
Fonts: Rajdhani (headings/body), Orbitron fallback, JetBrains Mono for numerics/status. Loaded via Google Fonts link in index.html with local fallbacks.

## Visual language
- 1px holo borders, corner brackets (`.br` x4) on every Panel, line-trace + clip-path assemble animation, faint scanline overlay plus slow sweep.
- All animation and transitions disabled under prefers-reduced-motion (CSS global rule; Orb draws a static ring, no rAF).
- Targets at least 44px (buttons, inputs, nav, toggles). Focus ring 2px cyan. Icon buttons carry aria-labels.

## Shell
- Left nav rail (96px, icon over label): Home, Agents, Tasks, Visual, Integrations, Extensions, [dynamic extension tabs from ext.ts via useExtensions], Browser, Desktop, Devices, Activity, Settings.
- Top ambient strip: connection state, CPU/RAM (only if core answers `system.stats`; omitted otherwise), agents active/total (from employees.list, status matching active|busy|running|working|executing), local clock.
- Home stays mounted (hidden when another tab is active) so wake-word commands still work and the transcript persists.

## Home HUD
- Reactor orb (SVG): tick gauge ring, segmented rotating rings, waveform ring, blade ring, counter-rotating triangles, pulsing core.
- States: offline (dim, paused), idle (gentle breathing), listening (waveform from Web Audio AnalyserNode on mic), thinking (fast rings, travelling bump), speaking (synthetic speech envelope, TTS exposes no audio).
- Transcript: last 6 messages as translucent floating cards under the orb; composer with MIC, SEND, VOICE toggle.
- Voice (voice.ts singleton): wake word via continuous webkitSpeechRecognition when Settings > Wake word is on. Matches jini and common mis-hearings (jeannie, genie, gini...). "Jini <command>" dispatches directly; bare "Jini" replies "Yes, <address>?" then takes the next utterance (12s window). Recognition pauses while speaking. Mic denial/unavailability surfaces as a status message, never fakes.
- Spoken replies: briefReply() strips markdown/code/URLs, speaks 1-2 sentences (~170 chars) and appends "The rest is on screen, <address>." when truncated. Address configurable (default "sir"), stored in localStorage `jini.prefs`.

## Approvals
- `permission.requested` (also accepts `permission.request`) pushes onto a queue; `permission.decided` removes it. Full-screen amber alertdialog: spoken prompt, description, actor, action type, params preview, risk badge, focus trapped, focus starts on DENY.
- APPROVE/DENY call `permission.respond {requestId, approved}`; failure keeps the dialog open with the error. Buttons disabled when link is lost. Queue cleared on disconnect.

## Screens
- Browser: `browser.status` (connected, tabs); refresh on `browser.status` event; bridge token shown masked with reveal/copy if the core includes `bridgeToken` (optional `bridgePort`), otherwise a "not reported" empty state; load-unpacked instructions.
- Desktop: `desktop.windows` table; `desktop.apps` launcher with filter; launch uses `desktop.act {action:'launch', name, path}`.
- Devices: `pairing.start` -> QR rendered with `qrcode` (toDataURL), live mm:ss countdown, auto-clears at expiry or on `device.paired`; `pairing.devices` list with Revoke (`pairing.revoke {id}`).
- Integrations: capabilities search/install/list/remove with RiskBadge (automatic cyan, controlled amber, critical red); install notes it needs approval; `capability.installed` event reloads.
- Visual: mind map nodes styled as holo nodes (cut-corner, glow), cyan edges, themed mermaid.
- Settings: new VOICE panel (wake word, spoken replies, form of address).
- Empty/disconnected states: shared Empty (glyph + title + hint, amber for offline, red for errors) and Offline; no fake data anywhere.

## api.ts additions
RpcMethod union extended (permission.respond, system.stats, browser.*, desktop.*, capabilities.*, pairing.*, extensions.*). New types: RiskLevel, PushEvent, PermissionRequest, PermissionRespondParams, SystemStats, BrowserStatus/Tab, DesktopApp/Window, Candidate, InstallResult, PairingStart, PairedDevice. Client now delivers object-shaped push events `{event:{type,...}}` (previously dropped) as PushEvent; legacy string events mapped to `{type,data}`.

## Integration needs (server side)
- Register `permission.respond {requestId, approved}`; broadcast `permission.requested` (current server broadcasts `permission.request` in server.ts line 53, UI accepts both) and `permission.decided`.
- Optional `system.stats -> {cpu, ram}` percent; optional `bridgeToken`/`bridgePort` in browser.status result; `desktop.act {action:'launch', name, path}`.
- tauri.conf.json CSP must allow fonts or fonts fall back locally: style-src https://fonts.googleapis.com, font-src https://fonts.gstatic.com.
- Web Speech recognition may be unavailable in WebView2; UI reports unsupported and keeps typing path.
- Dependencies added: qrcode, @types/qrcode (lockfile update by CI/integration).
