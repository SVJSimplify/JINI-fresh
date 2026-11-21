# Jini Architecture

## Components

- **Core** (`packages/core`): single authority for state and execution. Exposes a WebSocket endpoint speaking JSON request/response messages.
- **Desktop** (`apps/desktop`): web front end wrapped by Tauri; builds to a Windows executable.
- **Android** (`apps/android`): native Compose client. Holds only connection settings locally.

## Wire protocol

Request: `{"id": "<string>", "method": "<name>", "params": {...}, "token": "<pairing token>"}`

Response: `{"id": "<same id>", "result": <any>}` or `{"id": "<same id>", "error": "<message>"}`

| Method | Params | Result |
|--------|--------|--------|
| `handle` | `{text}` | Reply to a user command |
| `goals.list` | none | Goals |
| `employees.list` | none | Agents |
| `automations.list` | none | Automations |
| `audit.list` | none | Audit entries |
| `mindmap` | `{goalId}` | Tree or node list for one goal |
| `provider.get` | none | `{kind, baseUrl, model, apiKeyMasked}` |
| `provider.set` | `{kind, baseUrl, apiKey, model}` | Acknowledgement |

Correlation is by `id`; a client may have many requests in flight. The Android client times out a request after 90 seconds and fails all pending requests when the socket drops.

## Connectivity

Clients connect to a core URL directly, or to a relay URL when the core is not reachable. The relay is expected to forward frames unchanged; it is not part of this repository yet.

## Permissions and audit

The core is the only component that performs actions. Each action is checked against permission settings, then executed or denied, and the outcome is appended to the audit log exposed by `audit.list`. Clients are display and input surfaces.

## Provider

The core calls an OpenAI-compatible HTTP API using the configured base URL, key and model. Keys are write-only from the client perspective: `provider.get` returns a masked value.

## Android structure

| File | Responsibility |
|------|----------------|
| `Protocol.kt` | Encode requests, decode replies |
| `CoreClient.kt` | OkHttp WebSocket, request correlation, link state |
| `JiniViewModel.kt` | Screen state, refresh, command, mind map and provider actions |
| `Models.kt` | Tolerant mapping from JSON results to display models |
| `ui/` | Theme, arc-reactor orb, mind map canvas, voice helper, screens |

List results are rendered generically (title from `title`, `name`, `label`, `text` or `id`; detail from fields such as `status`, `role`, `schedule`), so the clients do not depend on a rigid item schema.
