# Jini

A personal AI operator you can talk to. Jini turns plain-language goals into plans, delegates them to AI "employees", and runs them under an explicit permission model. One core process holds all state; the desktop and Android apps are thin clients.

## Layout

| Path | Role |
|------|------|
| `packages/core` (`@jini/core`) | Core service: command handling, goals, employees, automations, audit log, LLM provider, WebSocket server |
| `apps/desktop` (`@jini/desktop`) | Web UI packaged with Tauri for Windows |
| `apps/android` | Native Kotlin + Jetpack Compose client (`dev.jini.app`) |
| `docs/ARCHITECTURE.md` | Design notes |

## Architecture

```
 Desktop (Tauri) ─┐
                  ├── WebSocket JSON ──> Jini core ──> LLM provider (HTTP, base URL + key)
 Android (Compose)┘   (direct or via relay)     └──> tools / automations, gated by permissions, logged to audit
```

Clients send `{id, method, params, token}` and receive `{id, result}` or `{id, error}`. Methods used by the clients: `handle {text}`, `goals.list`, `employees.list`, `automations.list`, `audit.list`, `mindmap {goalId}`, `provider.get`, `provider.set`.

## Permission model

- Every action Jini wants to take on your behalf passes through the core, which checks it against your permission settings before it runs.
- Clients authenticate to the core with a pairing token; calls without a valid token are rejected.
- Every executed or denied action is recorded and available through `audit.list`.
- Clients never hold provider keys after saving them; `provider.get` returns only a masked key.

## LLM provider configuration

Jini talks to any OpenAI-compatible HTTP endpoint. Configure it from the Settings screen of either client (or via `provider.set`):

| Field | Meaning |
|-------|---------|
| `kind` | Provider type label |
| `baseUrl` | API root, for example `https://api.openai.com/v1` or a local server |
| `apiKey` | Secret key, stored by the core, returned only masked |
| `model` | Model identifier |

## Android app

Screens: HUD (animated orb, transcript, text and voice input, spoken replies), Agents, Tasks, Visual (pinch-zoom radial mind map), Settings (core or relay URL, pairing token, provider). With no connection every screen shows an empty state; no sample data is bundled.

Build: `gradle -p apps/android testDebugUnitTest assembleDebug` (Gradle 8.9, JDK 17, Android SDK 35).

## Build and test

```
npm install
npm run typecheck -w @jini/core
npm test -w @jini/core
npm run build -w @jini/core
npm run build -w @jini/desktop
```

CI (`.github/workflows/ci.yml`) runs core, desktop web, Windows Tauri build, and Android build with unit tests.

## Status

Implemented:
- Core protocol client in the Android app with unit-tested codec
- Android UI: HUD, Agents, Tasks, Visual, Settings; voice input via `SpeechRecognizer` and speech output via `TextToSpeech`
- CI pipelines for all four targets

Planned or not verified:
- Relay service for reaching the core outside the local network (clients accept a relay URL, but no relay ships here)
- Transport encryption beyond what `wss://` provides; the Android app permits cleartext `ws://` for local development
- Encrypted-at-rest storage of the pairing token on Android (currently app-private SharedPreferences)
- Android release signing and store distribution
- The Android client has not been run on a device from this repository's CI; CI compiles and unit-tests only

## License

MIT, see `LICENSE`.
