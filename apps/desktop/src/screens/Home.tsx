import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "../api";
import { useStatus } from "../hooks";
import { Orb, type OrbState } from "../components/Orb";

interface Line {
  id: number;
  role: "you" | "jini" | "sys";
  text: string;
}

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
}

function recCtor(): (new () => SpeechRec) | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

let nid = 1;

export function Home() {
  const status = useStatus();
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceReply, setVoiceReply] = useState(true);
  const rec = useRef<SpeechRec | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const hasRec = recCtor() !== null;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  useEffect(
    () =>
      client.onEvent((e) => {
        const ev = e.event as unknown as { type?: string; text?: unknown } | undefined;
        if (ev && ev.type === "message" && typeof ev.text === "string") {
          const t = ev.text;
          setLines((l) => [...l, { id: -nid++, role: "jini", text: t }]);
        }
      }),
    []
  );

  const push = useCallback((role: Line["role"], t: string) => setLines((l) => [...l, { id: nid++, role, text: t }]), []);

  const speak = useCallback((t: string) => {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(t);
    u.onstart = () => setSpeaking(true);
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(u);
  }, []);

  const send = useCallback(
    async (t: string) => {
      const v = t.trim();
      if (!v || busy) return;
      push("you", v);
      setText("");
      if (status !== "connected") {
        push("sys", "Core offline. Message not delivered.");
        return;
      }
      setBusy(true);
      try {
        const r = await client.handle(v);
        const out = r.reply ?? r.text ?? JSON.stringify(r);
        push("jini", out);
        if (voiceReply) speak(out);
      } catch (e) {
        push("sys", `Error: ${(e as Error).message}`);
      } finally {
        setBusy(false);
      }
    },
    [busy, push, speak, status, voiceReply]
  );

  const toggleMic = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const C = recCtor();
    if (!C) return;
    const r = new C();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.continuous = false;
    let final = "";
    r.onresult = (e) => {
      let s = "";
      for (let i = 0; i < e.results.length; i++) {
        s += e.results[i][0].transcript;
        if (e.results[i].isFinal) final = s;
      }
      setText(s);
    };
    r.onend = () => {
      setListening(false);
      if (final) void send(final);
    };
    r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  };

  const orb: OrbState = status !== "connected" ? "offline" : listening ? "listening" : busy ? "thinking" : speaking ? "speaking" : "idle";

  return (
    <div className="home">
      <div className="orb-wrap">
        <Orb state={orb} />
        <div className="orb-state mono">{orb.toUpperCase()}</div>
      </div>
      <div className="transcript panel">
        <div className="panel-h mono">
          <span>TRANSCRIPT</span>
          <label className="mono small">
            <input type="checkbox" checked={voiceReply} onChange={(e) => setVoiceReply(e.target.checked)} /> VOICE REPLY
          </label>
        </div>
        <div className="log" aria-live="polite">
          {lines.length === 0 && <div className="empty mono">// AWAITING INPUT</div>}
          {lines.map((l) => (
            <div key={l.id} className={`ln ln-${l.role}`}>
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
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Speak or type a command" aria-label="Command" />
          <button type="button" className={`btn ${listening ? "on" : ""}`} onClick={toggleMic} disabled={!hasRec} title={hasRec ? "Voice input" : "Speech recognition unavailable"}>
            {listening ? "STOP" : "MIC"}
          </button>
          <button type="submit" className="btn primary" disabled={busy || !text.trim()}>
            SEND
          </button>
        </form>
      </div>
    </div>
  );
}
