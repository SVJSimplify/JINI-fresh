# Voice

Jini has its own ears and voice. See "Talking with Jini" in the README for what it does.

| Part | Where |
|---|---|
| Microphone, echo cancelling, speaker | `apps/desktop/src/voice.ts`, `public/mic.js` |
| Sound to the core and back | binary WebSocket frames: 16 kHz mono 16-bit in; out: utterance number (u32), rate (u32), 16-bit samples |
| When a person has started and finished | `packages/core/src/speech/turn.ts` |
| Models, in a process of their own | `packages/core/src/speech/worker.ts`, set up by `index.ts` |
| A service on the internet instead of the models (Deepgram, ElevenLabs) | `packages/core/src/speech/cloud.ts` |
| Listening for "Hey Jini", in a process of its own | `packages/core/src/speech/wake.ts` |
| Which of the two is in use, and the keys | `packages/core/src/speech/box.ts` |
| The conversation: answering, interrupting, news, yes and no | `packages/core/src/speech/talk.ts` |

A cloud service gets sound only while someone speaks: silence is told from speech on the PC (`Gate`). To add a service, add an entry to `CLOUD` with `hear`, `speak` and `voices`. A key is kept only after it spoke a sentence and understood it again.

A service of the user's own (`service: "custom"`) has an address and two model names and is used the way OpenAI's audio endpoints are. It must be https, except on the local network, and a key saved for one address is never sent to another.

The model for the name hears in pieces of a third of a second. A call that falls across two of them was missed about one time in five, so it listens twice, half a piece apart (`worker.ts`). While it waits, the microphone is opened without noise suppression and automatic gain, so the sound reaches the model as it is.

RPC: `voice.wake { on }`, `voice.wait { on }`, `voice.connect { service, key, custom }`, `voice.here`, `voice.forgetKey { service }`, `voice.choose { voice, lang }`, `voice.voices`, `voice.status`, `voice.install`, `voice.start { mode: "talk" | "dictate", sessionId }`, `voice.stop`, `voice.commit`, `voice.hush`, `voice.say { text }`, `voice.style { sid, speed }`. Events: `voice.woke`, `voice.state`, `voice.heard`, `voice.saying`, `voice.level`, `voice.hush`, `voice.duck`, `voice.error`. They go only to the window that has the microphone.

A yes or no in words answers an open question (`approvals.say`). Payments, passwords and security settings still need the button on the screen.
