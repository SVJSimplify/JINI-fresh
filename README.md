# Jini

A personal AI operator you can chat with. Jini turns plain-language goals into plans, delegates them to AI "employees", and runs them under an explicit permission model. One core process holds all state; the desktop and Android apps are thin clients.

## Get it on Windows

1. Take the newest `Jini_…_x64-setup.exe` from [Releases](https://github.com/SVJSimplify/JINI-fresh/releases) and open it. It is not signed with a Windows certificate yet, so Windows may say it does not know the publisher: choose More info, then Run anyway.
2. Press Start free, or choose I have my own key. That is the whole setup.

New versions are looked for every hour and fetched quietly. Restart to update appears in the menu once one is ready, and waits for work that is still running. Settings, Updates shows your version and looks at once. 

Everyday screens are Chat, Agents, Workshop, Terminal, Memory, What Jini can use and Settings. What Jini did (with the reason, and what can be put back), reminders, the plan map and the phone are in Settings, everything technical under Advanced. Stop everything shows in the menu whenever something runs (Ctrl and the full stop key).

## What it did, step by step

Every answer carries its steps: what Jini thought, each command, click and page, how long it took and what came back. Closed it is one line ("Ran 4 commands, used the browser, 1 failed"). Click it for the whole record, and any step for its input and output.

## Asking first

Looking around happens at once. Commands that change something, sending, deleting, installing and the like are asked about. "Always allow" says exactly what it covers ("commands that start with npm install", "clicking Send in WhatsApp") and is kept under Settings, where it can be taken back. Paying, passwords and security are asked about every time, and commands that only destroy are refused.

## Talking with Jini

Press the wave button next to the message box and talk. Jini hears soft speech, waits while you think, answers out loud while it is still writing, and stops the moment you talk over it. The microphone button next to it only writes down what you say. Bigger work goes on in the background while you keep talking.

The first time you choose where that happens. **Online service:** paste a [Deepgram](https://console.deepgram.com/), [ElevenLabs](https://elevenlabs.io/app/settings/api-keys) or [Sarvam](https://dashboard.sarvam.ai/) key. Sarvam is made for Indian languages, also mixed with English. Nothing is downloaded, and the sound of what you say goes to that service. Or give the address of any service that speaks and listens the way OpenAI's does, your own included. **On this PC:** it downloads two open models (about 612 MB), and no sound leaves your PC. What you said goes to your language model as text, like a typed message. Choose the voice and its speed in Settings.

Switch on **Hey Jini** in Settings and it listens for its name, so nothing has to be pressed. The microphone then stays open while Jini runs. A tiny model on this PC (17 MB) knows only that name, and nothing is kept or sent before you say it.

With an online service, a small model on this PC (Silero, 0.6 MB) tells your voice from a fan or a keyboard, so only speech is sent. If you go on after a pause, both halves are answered as one, and Jini learns how long you like to think. Someone talking behind you, or a television, is told apart by how much quieter it is, and the check mark sends what you see at once.

In the code: `packages/core/src/speech` (`turn.ts` decides when you have finished, `talk.ts` holds the conversation, `worker.ts` runs the models in a process of its own) and `apps/desktop/src/voice.ts` (microphone and speaker). Recognition is Parakeet TDT 0.6B v2 and the voice Supertonic 3, both through sherpa-onnx.

## Pull things up

"Pull up the weather in Pune", "pull up my reminders", "pictures of red pandas", "videos about sourdough", "results for electric scooters", "what my agents are doing", or a file, a folder of pictures or a list Jini writes. Each comes up as a live card beside the genie. Go on by voice ("next", "open the second one", "bigger", "close the weather", "close everything") or with the mouse: drag it, double-click its top to make it big, Escape to put it away. Weather is from Open-Meteo, pictures from Wikimedia Commons or Openverse, videos from YouTube, all without a key. A file on a card is shown to you, and is not sent to the language model (`packages/core/src/cards.ts`).

## Jini's own browser

What Jini looks up or fills in on the web happens in a browser of its own, the Edge that comes with Windows, hidden and with a profile of its own. Your browser is left alone unless you ask for it. The page comes up as a live card: you see it scroll, click and type, as it happens. Press **Take over** (or say "let me take over") and mouse and keys go to the page, "carry on" gives it back. While you hold it, Jini neither reads nor touches it, and what you type goes to the page only. Pictures are sent only while somebody looks (`own-browser.ts`, `components/LivePage.tsx`).

Jini knows its own screens (`places.ts`) and what the last update brought (`news.ts`, also in Settings under Updates). A test fails when a screen of the window is missing from its list.

## The workshop

Say "build me a lighthouse on a rock" and Jini builds it in 3D out of named parts, looks at a picture of the result when its language model can see, and puts right what it got wrong. Look at it as a real thing or as a hologram, turn it, take it apart, and ask for changes. Six models come with it.

**Use your hands** switches the webcam on: pinch and move to turn, two pinches to come closer, open hands apart to take it to pieces, palms together to make it whole, a pinch on a piece to take it out. Hands are found on this PC, and no picture is saved or sent. More light makes it quicker: webcams slow down in the dark. Where the camera allows it, Jini sets a shorter shutter then, and gives the camera its own setting back afterwards. A sign shows while the camera is on.

**Point and talk.** Rest the mouse on a part, press it, or point with your first finger, and say "what is this?", "make this red", "bigger", "take it out" or "undo". Those happen at once, without a language model. Anything else goes to the model, which knows what you point at. The wave button in the workshop starts a conversation without leaving it.

What is built from parts costs nothing beyond your language model. For animals, faces and other soft shapes you can connect [Tripo](https://developers.tripo3d.com/en/keys) with your own key under Models. Each one uses credits there, so Jini asks first. `.glb` files open too.

## The globe

Say "show me flights over Berlin, Hyderabad and Tokyo", "earthquakes today", "where is the ISS", "track flight AI 302" or "show me the sky over Pune". It finds places too: "where is Charminar on the map", "find coffee near me", "route from home to the airport", "how far is Goa". The place gets a needle and a name, and close up there are streets, water and houses. "Street view of the Eiffel Tower" opens a photo taken there: look about, and drive on with the arrows. The globe looks like the earth: satellite pictures that get finer as you come closer, yesterday's clouds, and city lights where it is night. "Switch to thermal", "night vision", "old screen" or "hologram" changes how it looks. It draws about one picture a second while nothing moves, and Light, Medium and Full under Layers set how much detail it has, or Automatic, which steps down by itself on a slow PC. "Turn on detection boxes" frames everything in view with its name, height and speed, "show me the cameras in London and Hong Kong at once" puts live road cameras side by side, and "the full picture of Tokyo" turns on all there is to know about a place; "go back" returns to the view from before. Nothing is fetched until you ask for it, and it is let go when you look away.

Ask about what is in a layer, over one place or several, on the screen or not: "which flights over Hyderabad go to Delhi, and when do they land". Mark parts of the map, "draw a red circle around the airport with 50 km called No drones", and use them as places.

"Take me round Tokyo" is a guided tour: Jini flies from sight to sight and tells you what Wikipedia knows about each, waits when you ask something, and shows a live camera where there is one. "Replay the last day" or "go back six hours" turns time back for earthquakes, satellites, day and night, and for planes as far as Jini watched them itself while it was running: nobody gives a whole day of flights away in a size a PC could ask for.
Point at something, with the mouse or a hand, and ask "what is this?". Tell Jini where you live, where your people live and when you travel: it knows who is awake, tells you when to leave for the airport, and that the plane is down. "Tell me when the ISS comes over", "tell me about earthquakes near home", "is it safe to go for a run?" and "brief me" work too.

Everything comes from free, open sources, asked straight from your PC: [airplanes.live](https://airplanes.live), [adsb.fi](https://adsb.fi), [adsb.lol](https://adsb.lol) (ODbL) and [OpenSky](https://opensky-network.org) (planes), [adsbdb](https://www.adsbdb.com) (routes), [CelesTrak](https://celestrak.org) (satellites), [USGS](https://earthquake.usgs.gov) (earthquakes), [NASA EONET](https://eonet.gsfc.nasa.gov) (storms, fires, volcanoes), [RainViewer](https://www.rainviewer.com) (rain), [Open-Meteo](https://open-meteo.com) (weather, air from CAMS, places), [The Space Devs](https://thespacedevs.com) (launches), [Fintraffic](https://www.digitraffic.fi) (ships in the Baltic, road cameras), [TfL](https://tfl.gov.uk), Singapore's data.gov.sg, Hong Kong's DATA.GOV.HK, the cities of Toronto and Calgary, DriveBC, Statens vegvesen (Norway), Vegagerðin (Iceland) and Caltrans (road cameras), [Radio Browser](https://www.radio-browser.info), [GDELT](https://www.gdeltproject.org) or the BBC's feed (headlines) and [OSRM](https://project-osrm.org) (drives), [Photon](https://photon.komoot.io) by komoot (places), and [OpenFreeMap](https://openfreemap.org) with [OpenMapTiles](https://openmaptiles.org) (streets), [Sentinel-2 cloudless](https://s2maps.eu) by EOX (the ground from above, 2016), NASA's [GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api) and Blue Marble (clouds, the whole earth), the streets and places from the data of [OpenStreetMap](https://www.openstreetmap.org/copyright). What is told on a tour comes from [Wikipedia](https://en.wikipedia.org) (CC BY-SA 4.0). Street photos come from [Panoramax](https://panoramax.fr) and [KartaView](https://kartaview.org) with the name of who took them; Google Street View opens in your browser. How a place is picked and framed, how street photos are asked for and looked about in, the thermal, night and screen looks, the boxes, and which cameras are open to everybody, comes from [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view) by Bilawal Sidhu. Ships of the whole world need a free key from [aisstream.io](https://aisstream.io). It is for looking, not for navigation or safety.

## Behind the first screen

Under Make it yours, First screen, there are eight dark roads to put behind it, from a highway at dusk to a wet street with lanterns, and room for a picture of your own, which stays on your PC. Snow is a switch. The roads are no photographs: `apps/desktop/src/scenes/road.ts` works each one out on the graphics card, once.

## Hands-free

Every button, switch, choice and field in Jini's window works by the name that is written on it: "turn on snow", "press Layers", "set the speed to faster", "scroll down", "go back". That goes straight to the window, without a language model, and what is meant is ringed for a moment. A model can use the window too (`jini_window`), but not what decides how far it may go: permissions, trusted folders, keys, plugins, phones and updates change only by your own words or hand, and questions for permission are never pressed from there (`packages/core/src/pilot.ts`, `apps/desktop/src/pilot.ts`).

## What goes on now

The side bar shows what goes on, for as long as it does: the song that plays, with its picture, place and buttons, and the apps, pages, timers, commands and helpers Jini started. The song comes from Windows itself, so it follows Spotify, a browser tab or any other player, also when you started it yourself. Press one to go to it, or say "pause", "next song", "what is playing" or "stop everything". With the side bar hidden it is a small pill in the corner.

## Channels and scheduled work

There is one main chat for everything, and channels for what goes on for longer, each with a purpose and a folder. They work side by side and know of each other: "tell #website to use the new logo" works from anywhere, and the answer comes back. A dot shows who works, who needs you and what is new. Older chats are kept under Earlier chats.

"Brief me at 8 every morning" and "check that flight every hour" run by themselves, answer in the chat they were asked in, speak up only when something is new if you want that, and catch up when the PC was asleep. While something is scheduled, closing the window tucks Jini away beside the clock (Settings, When you close the window).

## Missions

Give one bigger goal, and Jini divides it among Claude Code, Codex, your own agents and itself. When more than one of them has a part, the main screen shows all of them around the ring: what each does right now, who waits for whom, how long it takes, and the answer at the end. Parts that do not need each other are done at the same time. Back to the chat puts it away, Watch it on the card brings it back.

## One terminal for both

Terminal is a real one: PowerShell, Command Prompt or Git Bash. Jini sees what is on it, so you can ask about an error or let it type. It asks before a command that changes something.

**Watching Claude Code and the others.** When Jini gives work to Claude Code, Codex or another agent, a terminal of its own shows it live: what it says, each command with its output, and every change to a file line by line. When it is done, "Go on in Claude Code yourself" opens the same conversation in the agent's own window.

One yes is enough. Name a folder yourself, or allow it once, and the agent changes files and runs commands in there without asking again, until Jini is closed. It still asks before it deletes something, publishes, touches passwords or leaves the folder. If you would rather be asked each time, switch that on in Settings.

In Settings you can name folders of single projects where Jini, Claude Code and Codex may change files and run commands without asking. Publishing, deleting a lot and anything that reaches outside the folder is still asked about.

## Live control

`Ctrl Alt J` opens a small bar over your other windows. Say what to do in the app underneath: "scroll down", "click Save", "open Spotify", or anything longer. Plain commands happen at once, without a language model. The rest goes to the model together with the text of the app in front, never a picture. Jini's own pointer glides to what it uses, and your mouse stays yours. "Switch to Spotify", "switch back", "put Edge and Notepad side by side" and "minimize this" work too. Escape stops, Escape twice closes. It asks before sending, paying or deleting, like everywhere else.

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

Clients send `{id, method, params, token}` and receive `{id, result}` or `{id, error}`. Methods used by the clients: `handle {text}`, `goals.list`, `employees.list`, `automations.list`, `audit.list`, `mindmap {goalId}`, `provider.get`, `provider.set`, `permission.respond {requestId, approved}`, `system.stats`, `browser.status|run`, `desktop.apps|windows|act`, `capabilities.search|install|list|remove`, `pairing.start|devices|revoke|tunnel`, `extensions.list|generate|rollback|remove|source`.

## Permission model

- Every action Jini wants to take on your behalf passes through the core, which checks it against your permission settings before it runs.
- Clients authenticate to the core with a pairing token; calls without a valid token are rejected, and so are web pages from other sites.
- Installs (plugins, skills, MCP servers) always ask. "Always allow" is never kept for them.
- A paired phone can chat, answer questions and see tasks. Anything that changes what runs on the PC stays on the PC.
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
- Core: intent routing, goals, employees, automations, permission broker with audit log, LLM provider (any OpenAI-compatible or Anthropic endpoint)
- Browser control: `BrowserBridge` plus the Chromium extension in `apps/browser-extension`; owned background tabs, permission-gated clicks and typing, no password-field input
- App control (Windows): apps are read as text through UI Automation (no screenshots, so any model that can call tools works), then clicked, typed and scrolled in. Asks once per app and again before steps such as Send, Delete or Pay. Never reads or fills passwords. Built from parts of Freefall in `packages/freefall-control`; apps that describe nothing are read with Windows text recognition
- Capability discovery and install: search the MCP registry, npm and GitHub, risk scoring, sandboxed npm install, skill install, MCP connect
- Phone pairing: QR pairing, X25519 key exchange, end-to-end encrypted frames; the desktop itself acts as the relay room on a local port that is exposed through a Cloudflare quick tunnel (no account or login)
- UI extensions: generated sandboxed tabs with versioning and rollback
- Desktop app on Astryx (Meta's open-source design system) with its own theme in `apps/desktop/src/theme.ts`; fonts are bundled locally
- Workshop: 3D models from parts (`workshop.ts`, drawn in `apps/desktop/src/workshop`), hand control through MediaPipe, Tripo as an extra (`sculpt.ts`)
- Shared terminals (`shells.ts`), trusted folders (`trust.ts`), editing and searching files, sound, clipboard and looking at pictures
- Reminders and schedules: once, every N minutes, daily, or on chosen weekdays, shown in the app and as system notifications
- Desktop self-update: checks GitHub Releases on startup and offers a signed installer in the HUD
- Android app: HUD, Agents, Tasks, Visual, Settings, relay pairing with encrypted transport
- CI for core, extension, desktop web, Windows installer and Android

Not verified:
- Hand control was tried with a drawn hand in front of a pretend camera, Hey Jini with recorded voices, Tripo and the voice services with stand-ins. Not yet with a real webcam, microphone or account
- Android has not been exercised on a real device from CI; it is compiled and unit-tested only. App control is tested in CI on Windows against Notepad, a form, a browser page and a picture-only window
- Android release signing and store distribution

## Setup

Browser extension:
1. Open `chrome://extensions` in a Chromium browser and enable Developer mode.
2. Choose Load unpacked and select `apps/browser-extension` (the installed app ships it under its `resources/browser-extension` folder; Settings, Advanced, Browser extension shows the exact path).
3. Open the extension popup and paste the bridge token from that screen.

Phone pairing:
1. Install the desktop app. It bundles `cloudflared`, which opens a free Cloudflare quick tunnel to a local pairing port (7778) only; the control port 7777 is never exposed.
2. In Settings, Phone choose Show a code and scan the QR code from the Android app. The QR carries the current `https://*.trycloudflare.com` address.
3. A quick tunnel gets a new random address each time the desktop restarts. When that happens the Phone screen says so; scan a new code with each phone to reconnect.

Core environment: `JINI_PORT`, `JINI_DATA_DIR`, `JINI_SKILLS`, `JINI_CLOUDFLARED` (path to cloudflared, set by the desktop app), `JINI_PAIR_PORT`, `JINI_EXTENSION_DIR`.

Prerelease installers are published from `main` (tag `build-N`) and from `feat/jarvis-v2` (tag `jarvis-v2-build-N`). Stable releases `v0.1.N` carry the signed installer and `latest.json` that the desktop updater reads.

## Updating Jini

Download `Jini-Setup.exe` from the release and press Install. The genie comes out of the lamp as far as the installation is, and then Jini opens. It is a small window (`apps/setup`) around the plain Windows setup, which travels inside it, does the work and is what updates use. `Jini-Setup.exe /S` installs without a window. After that it keeps itself up to date: it looks at the start and every hour, fetches the signed installer quietly, and offers Restart to update in the menu.

Which builds an app sees is fixed when it is built (`Prepare build config` in `.github/workflows/ci.yml`): `feat/jini-autonomous` has a channel of its own, and preview builds of `feat/memory-upgrade` lead there too. Every other build looks at the newest release. Before anything is published, CI installs the finished installer and opens a terminal in it (`packages/core/test/windows/installed.mjs`).

Maintainer one-time setup for signed updates:
1. Generate a signing key: `npx @tauri-apps/cli signer generate -w ~/.tauri/jini.key`
2. Paste the printed public key into `apps/desktop/src-tauri/tauri.conf.json` in place of `REPLACE_WITH_PUBKEY` (`plugins.updater.pubkey`).
3. Add the secrets: `gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/jini.key` and `gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Without the signing secret CI still builds the installer but skips the release and `latest.json`.

## Plugins, skills and MCP

Jini reads plugins in the Claude Code layout, so existing plugins work as they are:
`.claude-plugin/plugin.json`, `skills/*/SKILL.md`, `commands/*.md` (slash commands with `$ARGUMENTS`),
`agents/*.md` (helpers for the `delegate` tool), `hooks/hooks.json` (PreToolUse, PostToolUse,
UserPromptSubmit, SessionStart) and `.mcp.json`. Install from Settings, Advanced, Plugins and servers with `owner/repo`,
`plugin@owner/marketplace` or a folder path. Jini lists every command and server a plugin would run
and asks before installing it. MCP servers can also be added by hand and reconnect on their own.

Other agent features: Act and Plan modes, a to-do list per chat, permission rules (allow, ask or
never, with wildcards, plus "Always allow" on approvals), retries and backup models, chat
summaries for long conversations, helper agents, routines (Goose recipe format) and streamed
replies. Settings, Advanced, Engine can switch the loop to Cline's open-source agent runtime.

## Agent and tools

Jini's core runs an agent loop: the model picks from a fixed set of typed tools (`packages/core/src/tools/`), fills in their arguments, sees each result and continues until the request is done. Every tool has a schema, a usage doc and examples. Arguments are checked in code before anything runs; a bad call is sent back to the model with the tool's doc instead of running. Each call ends as `ok`, `failed`, `rejected_args`, `denied`, `not_possible` or `unknown_tool`, and the app shows which. Tools from connected MCP servers are added automatically. Conversations are saved in the local SQLite database and earlier turns are sent as context.

Long-term memory is a layered fact graph in SQLite (`packages/core/src/memory.ts`): `working` facts for the current task expire after a day, `episodic` facts fade if unused, and `core` facts (what the user asks Jini to remember, or facts recalled often) stay. Updating a fact closes the old one instead of deleting it. A page of the main facts goes with every message; it only changes when something new is learned, so providers can bill it at the cached price. The layering follows ideas from Letta/MemGPT and Graphiti; the code is Jini's own.

One memory ties everything together (`packages/core/src/fabric.ts`): facts, people, chats, apps, reminders, agents, skills, plugins and routines are things, and ties say how they belong together. Searching it needs no model and no network. Earlier chats are searchable too. When a chat has been quiet for 90 seconds, one small model call (`learn.ts`) lists lasting facts the user stated; each is checked in code against the user's own words, and passwords, PINs and card numbers are never kept. It can be switched off on the Memory screen, which also shows, searches and forgets what is known.

Apps on Windows come from an index built from the Start menu (`apps.ts`), so nothing has to be set up. It is read at start, when the Start menu changes, every 30 minutes, and once more when an app is not found. Tips on how to use an app are kept with it. `open_url` and `play_video` (`web.ts`) can use a named browser and profile, look at what the window shows afterwards, and say a video plays only when it does. `take_photo` uses the Windows camera and asks every single time.

The user's own agents are real workers: each has a job and instructions, is listed to the model, does its work through the same tools and rules, and its past work is kept (`runs.ts`) and tied into memory. Claude Code, Codex, OpenCode and Hermes are found on the PC and driven through the Agent Client Protocol (`acp.ts`, `coders.ts`). They keep their own sign-in, are always put in a mode that asks, and every question they have is a normal approval that cannot be made permanent. Starting one in a folder asks first. For Claude Code and Codex a small open source adapter is fetched from npm once, after asking.

Bigger requests get a real plan (`plan.ts`: one small model call in a fixed shape, checked in code) and are carried out in the background (`jobs.ts`, `background.ts`) while the chat stays free. Each step has somebody who does it, steps that fail are planned around, the last step looks whether the goal was met, and the result is told when the conversation pauses. Jobs survive a restart. Only one of them uses the screen at a time, and only when nobody is using the PC. A free model's hourly limit makes jobs wait, never the chat (`gate.ts`).

Jini does everyday things by itself. Sending, paying, deleting, installing, changing security or account settings, taking photos and giving out personal details always ask, every time (`permissions.ts`, `weighty` in `freefall.ts`). How a voice plugs in: `docs/voice.md`.

Long chats are folded before they outgrow the model (`compact.ts`): sized by the model's own context, tried with the backup models, with growing pauses after failures, and with the user's own sentences when no model answers. The full messages stay visible and searchable.

Web search (`search.ts`) goes to Exa, then Parallel, then DuckDuckGo, and says which one answered. The first two work without a key up to a daily limit; an Exa key can be added in Settings, Advanced.

Large tool outputs (over about 4 KB) are stored in SQLite with full-text search, and the model receives the first part with a reference; it reads more with the `result_query` tool. This keeps page reads and window trees from filling the context.

Server methods: `turn.cancel`, `turns.active`, `memory.list`, `memory.forget`, `memory.forgetOne`, `memory.setLearning`, `fabric.map`, `fabric.about`, `fabric.search`, `fabric.forget`, `search.get`, `search.set`, `tools.list`, `sessions.list`, `sessions.get`, `sessions.new`, `sessions.rename`, `sessions.delete`; `handle` accepts an optional `sessionId`.

## License

MIT, see `LICENSE`. Third-party components and their licenses are listed in `THIRD_PARTY_NOTICES.md`.
