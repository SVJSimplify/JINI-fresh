import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "../api";
import { useCoreEvent, useStatus } from "../hooks";
import { setPrefs, usePrefs } from "../prefs";
import { briefReply, voice, useVoice } from "../voice";
import { Orb, type OrbState } from "../components/Orb";

interface Line {
  id: number;
  role: "you" | "jini" | "sys";
  text: string;
}

let nid = 1;

const STATE_TEXT: Record<OrbState, string> = {
  offline: "CORE OFFLINE",
  idle: "STANDING BY",
  listening: "LISTENING",
  thinking: "PROCESSING",
  speaking: "SPEAKING"
};

export function Home() {
  const status = useStatus();
  const prefs = usePrefs();
  const v = useVoice();
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  const push = useCallback((role: Line["role"], t: string) => setLines((l) => [...l, { id: nid++, role, text: t }]), []);

  useCoreEvent((e) => {
    if (e.type === "message" && typeof e.text === "string") push("jini", e.text);
  });

  const send = useCallback(
    async (t: string) => {
      const q = t.trim();
      if (!q || busy) return;
      push("you", q);
      setText("");
      if (status !== "connected") {
        push("sys", "Core offline. Message not delivered.");
        return;
      }
      setBusy(true);
      try {
        const r = await client.handle(q);
        const out = r.reply ?? r.text ?? JSON.stringify(r);
        push("jini", out);
        const p = prefsRef.current;
        if (p.voiceReply) voice.speak(briefReply(out, p.address));
      } catch (e) {
        push("sys", `Error: ${(e as Error).message}`);
      } finally {
        setBusy(false);
      }
    },
    [busy, push, status]
  );

  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    voice.setHandler((t) => void sendRef.current(t));
    return () => voice.setHandler(null);
  }, []);

  useEffect(() => {
    if (v.mode === "command" && v.heard) setText(v.heard);
  }, [v.mode, v.heard]);

  const listening = v.mode === "command";
  const orb: OrbState = status !== "connected" ? "offline" : listening ? "listening" : busy ? "thinking" : v.speaking ? "speaking" : "idle";
  const recent = lines.slice(-6);

  return (
    <div className="hud">
      <div className="hud-orb">
        <Orb state={orb} />
        <div className="orb-state mono" aria-live="polite">
          <span>{STATE_TEXT[orb]}</span>
          {prefs.wake && v.mode === "wake" && <span className="dim small"> / SAY "JINI"</span>}
          {v.error && <span className="amber small"> / {v.error}</span>}
        </div>
      </div>

      <div className="deck">
        <div className="log" aria-live="polite" aria-label="Transcript">
          {lines.length === 0 && (
            <div className="card-ln empty-ln mono small">
              {status === "connected" ? "AWAITING INPUT" : "CORE OFFLINE. LINK A TOKEN IN SETTINGS."}
            </div>
          )}
          {recent.map((l) => (
            <div key={l.id} className={`card-ln ln-${l.role}`}>
              <span className="who mono">{l.role === "you" ? "YOU" : l.role === "jini" ? "JINI" : "SYS"}</span>
              <span className="tx">{l.text}</span>
            </div>
          ))}
          <div ref={end} />
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Speak or type a command" aria-label="Command" disabled={busy} />
          <button
            type="button"
            className={`btn ${listening ? "on" : ""}`}
            onClick={() => (listening ? voice.stopListening() : voice.listenOnce())}
            disabled={!v.sttSupported}
            aria-pressed={listening}
            aria-label={listening ? "Stop listening" : "Start voice input"}
            title={v.sttSupported ? "Voice input" : "Speech recognition unavailable"}
          >
            {listening ? "STOP" : "MIC"}
          </button>
          <button type="submit" className="btn primary" disabled={busy || !text.trim()}>
            SEND
          </button>
          <label className="tgl mono small" title="Spoken replies">
            <input type="checkbox" checked={prefs.voiceReply} onChange={(e) => setPrefs({ voiceReply: e.target.checked })} />
            <span>VOICE</span>
          </label>
        </form>
      </div>
    </div>
  );
}
