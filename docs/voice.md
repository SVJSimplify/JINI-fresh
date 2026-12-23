# Adding a voice mode

The core is ready for one. A voice mode turns speech into text and text into speech; everything else is already here, over the same WebSocket the window uses (`ws://127.0.0.1:7777`, `{id, method, params, token}`).

| You need | Use |
|---|---|
| Send what was said | `handle {text, sessionId}`. Bigger requests answer `On it.` at once and go on in the background |
| Hear the answer while it is written | event `message.delta {sessionId, text}` |
| Text to read aloud | `spoken` on the event `message`. One or two sentences, without tables, code or links. `text` has everything, for the screen |
| News from the background | the same event with `news: true`. It comes only in a pause |
| Say that somebody is talking | `talk.state {busy: true}` when speech starts, `{busy: false}` when it ends. Repeat `true` every 10 seconds; it runs out after 20, so a crash cannot keep Jini quiet |
| Interrupt | stop your own playback, then `turn.cancel {sessionId}` if Jini is still answering. Jobs in the background go on |
| Yes or no to a question | `approvals.say {text}` before `handle`. The answer is `yes`, `no`, `on screen`, `which` or `null` |
| Follow and stop jobs | `jobs.list`, `jobs.stop {id}`, `jobs.tell {id, text}`, event `job.updated {job}` |

## Rules for spoken answers

`approvals.say` decides in code, never with a model. It takes a plain yes or no, and only when exactly one question is open:

- `yes` or `no`: the question is answered. Do not send the words to `handle`.
- `on screen`: the question is about money, deleting, installing, passwords or account settings. Those are answered with the button on the card. A spoken no always counts.
- `which`: more than one question is open. Say so and point to the cards.
- `null`: it was not an answer. Send the words to `handle`.

Read the question aloud before you listen for the answer: event `permission.requested`, `request.action.description`. Only pass on what the microphone heard. Text that Jini itself reads out must not come back in as the user's words, so mute the microphone or use echo cancellation while it speaks.

## A minimal loop

1. Speech starts: stop playback, `talk.state {busy: true}`.
2. Speech ends: `talk.state {busy: false}`, then `approvals.say {text}`. If the answer is `null`, `handle {text}`.
3. On `message` for this chat: read `spoken`.
4. On `permission.requested`: read the first line of the description and listen again.
