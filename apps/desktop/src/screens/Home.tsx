import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { client, type ChatMessage, type SessionInfo } from "../api";
import { useCoreEvent, useStatus } from "../hooks";
import { setPrefs, usePrefs } from "../prefs";
import { briefReply, voice, useVoice } from "../voice";
import { Echo } from "../components/Echo";
import { Orb3D } from "../components/Orb3D";
import type { OrbState } from "../components/Orb";

interface ToolRun {
  id: string;
  tool: string;
  status: string;
  message?: string;
}

interface Line {
  id: string;
  role: "you" | "jini" | "sys";
  text: string;
  tools: ToolRun[];
}

const STATE_TEXT: Record<OrbState, string> = {
  offline: "Core offline",
  idle: "Ready",
  listening: "Listening",
  thinking: "Working on it",
  speaking: "Speaking"
};

const STATUS_LABEL: Record<string, string> = {
  running: "running",
  ok: "done",
  failed: "failed",
  rejected_args: "bad input",
  denied: "not allowed",
  not_possible: "can't do here",
  unknown_tool: "unknown tool"
};

const pretty = (tool: string) => tool.replace(/^mcp_/, "").replace(/_/g, " ");

function toLines(msgs: ChatMessage[]): Line[] {
  return msgs.map((m) => ({
    id: m.id,
    role: m.role === "user" ? "you" : "jini",
    text: m.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("\n"),
    tools: m.parts.flatMap((p) => (p.type === "tool" ? [{ id: p.callId, tool: p.tool, status: p.status, message: p.message }] : []))
  }));
}

let nid = 1;
const spring = { type: "spring", stiffness: 420, damping: 32 } as const;

export function Home() {
  const status = useStatus();
  const prefs = usePrefs();
  const v = useVoice();
  const [lines, setLines] = useState<Line[]>([]);
  const [live, setLive] = useState<ToolRun[]>([]);
  const liveRef = useRef<ToolRun[]>([]);
  liveRef.current = live;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [current, setCurrent] = useState<string>("");
  const end = useRef<HTMLDivElement>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const refresh = useCallback(async () => {
    const r = await client.sessions();
    setSessions(r.sessions);
    return r;
  }, []);

  const open = useCallback(async (id: string) => {
    const r = await client.session(id);
    setCurrent(id);
    setLines(toLines(r.messages));
  }, []);

  useEffect(() => {
    if (status !== "connected") return;
    void refresh().then((r) => (r.current ? open(r.current) : undefined), () => undefined);
  }, [status, refresh, open]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [lines, live]);

  const push = useCallback((role: Line["role"], t: string, tools: ToolRun[] = []) => setLines((l) => [...l, { id: `l${nid++}`, role, text: t, tools }]), []);

  useCoreEvent((e) => {
    const step = e.step as { id?: string; title?: string; status?: string; outcome?: string; error?: string; result?: string } | undefined;
    if (!step?.id) return;
    if (e.type === "step.started") setLive((r) => [...r, { id: step.id!, tool: step.title ?? "tool", status: "running" }]);
    if (e.type === "step.finished")
      setLive((r) => r.map((x) => (x.id === step.id ? { ...x, status: step.outcome ?? (step.status === "done" ? "ok" : step.status ?? "failed"), message: step.error ?? step.result } : x)));
  });

  const send = useCallback(
    async (t: string) => {
      const q = t.trim();
      if (!q || busy) return;
      push("you", q);
      setText("");
      if (status !== "connected") {
        push("sys", "Jini's core is offline, so the message wasn't sent.");
        return;
      }
      setBusy(true);
      voice.setBusy(true);
      setLive([]);
      try {
        const r = await client.handle(q, current || undefined);
        const out = r.reply ?? r.text ?? JSON.stringify(r);
        push("jini", out, liveRef.current);
        setLive([]);
        if (r.sessionId && r.sessionId !== current) setCurrent(r.sessionId);
        void refresh();
        const talking = !prefsRef.current.textMode;
        if (talking || prefsRef.current.voiceReply) voice.speak(briefReply(out, prefsRef.current.address, talking));
      } catch (e) {
        push("sys", `Error: ${(e as Error).message}`);
      } finally {
        setBusy(false);
        voice.setBusy(false);
      }
    },
    [busy, push, status, current, refresh]
  );

  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    voice.setHandler((t) => void sendRef.current(t));
    return () => voice.setHandler(null);
  }, []);

  // Voice is the default: Jini starts listening as soon as its voice is ready.
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!prefs.textMode && !paused && status === "connected") voice.startConversation();
    else voice.stopConversation();
  }, [prefs.textMode, paused, status]);
  useEffect(() => () => voice.stopConversation(), []);

  const newChat = async () => {
    const s = await client.newSession();
    setCurrent(s.id);
    setLines([]);
    void refresh();
  };

  const listening = v.mode === "command" || (v.mode === "convo" && !busy && !v.speaking);
  const orb: OrbState = status !== "connected" ? "offline" : listening ? "listening" : busy ? "thinking" : v.speaking ? "speaking" : "idle";
  const core = v.core;

  return (
    <div className="chat-layout">
      <aside className="chats" aria-label="Chats">
        <motion.button className="btn new-chat" whileTap={{ scale: 0.96 }} onClick={() => void newChat()} disabled={status !== "connected"}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          New chat
        </motion.button>
        <AnimatePresence initial={false}>
          {sessions.map((s) => (
            <motion.button
              key={s.id}
              layout
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -12 }}
              transition={spring}
              className={`chat-item ${s.id === current ? "act" : ""}`}
              onClick={() => void open(s.id)}
              title={s.title}
            >
              {s.title}
            </motion.button>
          ))}
        </AnimatePresence>
      </aside>

      <div className={`hud ${prefs.textMode ? "" : "voice"}`}>
        <div className="hud-orb" onClick={() => v.speaking && voice.cancelSpeech()}>
          <Orb3D state={orb} />
          <div className="orb-state" aria-live="polite">
            <AnimatePresence mode="wait">
              <motion.span key={orb} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
                {STATE_TEXT[orb]}
              </motion.span>
            </AnimatePresence>
            {prefs.wake && v.mode === "wake" && <span className="dim small"> · say "Jini"</span>}
          </div>
        </div>

        <div className="deck">
          {core.state !== "ready" && status === "connected" && (
            <div className="voice-setup">
              {core.state === "missing" && (
                <>
                  <span className="small">Jini's voice runs on this PC. It needs a one-time download of about {Math.round(core.downloadBytes / 1e6)} MB.</span>
                  <motion.button className="btn primary" whileTap={{ scale: 0.95 }} onClick={() => void voice.prepare()}>
                    Download voice
                  </motion.button>
                </>
              )}
              {core.state === "downloading" && (
                <>
                  <span className="small">Downloading the {core.item}…</span>
                  <div className="progress">
                    <i style={{ width: `${Math.round(core.progress * 100)}%` }} />
                  </div>
                </>
              )}
              {core.state === "loading" && <span className="small dim"><span className="spin" aria-hidden /> Getting the voice ready…</span>}
              {core.state === "error" && <span className="small amber">Voice error: {core.error}</span>}
            </div>
          )}

          {prefs.textMode ? (
            <>
          <div className="log" aria-live="polite" aria-label="Conversation">
            {lines.length === 0 && !busy && (
              <div className="hello">
                <Echo size={92} mood={status === "connected" ? (orb === "listening" ? "listening" : "idle") : "offline"} wake label="Echo, Jini's genie" />
                <h3>{status === "connected" ? "What can I do for you?" : "Jini is offline"}</h3>
                <p>{status === "connected" ? "Ask me anything, or tap the mic." : "Link a core token in Settings."}</p>
              </div>
            )}
            {lines.map((l) => (
              <div key={l.id} className={`card-ln ln-${l.role}`}>
                <span className="who small">{l.role === "you" ? "You" : l.role === "jini" ? "Jini" : "System"}</span>
                <span className="tx">{l.text}</span>
                {l.tools.length > 0 && <Tools runs={l.tools} />}
              </div>
            ))}
            {busy && (
              <div className="card-ln ln-jini">
                <span className="who small">Jini</span>
                {live.length ? (
                  <Tools runs={live} />
                ) : (
                  <span className="thinking-ln" aria-label="Thinking">
                    <Echo size={30} mood="thinking" />
                    <span className="typing" aria-hidden>
                      <i />
                      <i />
                      <i />
                    </span>
                  </span>
                )}
              </div>
            )}
            <div ref={end} />
          </div>

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
          >
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask Jini, or say “Jini”…" aria-label="Message" disabled={busy} />
            <button
              type="button"
              className={`icon-btn ${prefs.voiceReply ? "on" : ""}`}
              onClick={() => setPrefs({ voiceReply: !prefs.voiceReply })}
              aria-pressed={prefs.voiceReply}
              title={prefs.voiceReply ? "Spoken replies on" : "Spoken replies off"}
              aria-label="Spoken replies"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 5 6 9H3v6h3l5 4V5z" />
                {prefs.voiceReply ? <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /> : <path d="m16 9 5 6M21 9l-5 6" />}
              </svg>
            </button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              className={`icon-btn mic ${listening ? "on" : ""}`}
              onClick={() => (listening ? voice.stopListening() : voice.listenOnce())}
              disabled={!v.sttSupported}
              aria-pressed={listening}
              aria-label={listening ? "Stop listening" : "Start voice input"}
              title={v.sttSupported ? "Voice input" : "Download the voice models first"}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </motion.button>
            <button type="button" className="icon-btn" onClick={() => setPrefs({ textMode: false })} title="Talk instead" aria-label="Switch to voice">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" /></svg>
            </button>
            <motion.button type="submit" whileTap={{ scale: 0.9 }} className="send-btn" disabled={busy || !text.trim()} aria-label="Send">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </motion.button>
          </form>
            </>
          ) : (
            <div className="voice-stage">
              <div className="captions" aria-live="polite" aria-label="Conversation">
                {lines.length === 0 && !busy && (
                  <div className="hello">
                    <Echo size={84} mood={status === "connected" ? (listening ? "listening" : "idle") : "offline"} wake label="Echo, Jini's genie" />
                    <h3>{status !== "connected" ? "Jini is offline" : v.sttSupported ? "Just talk. I'm listening." : "Jini's voice isn't set up yet"}</h3>
                    <p>{v.sttSupported ? "Speak naturally. Tap the orb or the stop button to cut me off." : "Download the voice above, or choose a cloud voice in Settings."}</p>
                  </div>
                )}
                <AnimatePresence initial={false}>
                  {lines.slice(-2).map((l) => (
                    <motion.p key={l.id} className={`cap cap-${l.role}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>
                      {l.text}
                    </motion.p>
                  ))}
                </AnimatePresence>
                {busy && (live.length ? <Tools runs={live} /> : <span className="thinking-ln"><Echo size={26} mood="thinking" /><span className="dim small">Thinking…</span></span>)}
              </div>
              <div className="voice-bar">
                <button className="icon-btn" onClick={() => setPrefs({ textMode: true })} title="Type instead" aria-label="Switch to typing">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="2.5" y="6" width="19" height="12" rx="2.5" /><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9" /></svg>
                </button>
                <motion.button
                  className={`talk-btn ${listening ? "live" : ""} ${paused ? "paused" : ""}`}
                  whileTap={{ scale: 0.92 }}
                  onClick={() => (v.speaking ? voice.cancelSpeech() : setPaused((p) => !p))}
                  disabled={!v.sttSupported}
                  aria-label={v.speaking ? "Stop talking" : paused ? "Resume listening" : "Pause listening"}
                  title={v.speaking ? "Stop" : paused ? "Resume listening" : "Pause listening"}
                >
                  {v.speaking ? (
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                  ) : (
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="9" y="3" width="6" height="11" rx="3" />
                      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                      {paused && <path d="M3 3l18 18" />}
                    </svg>
                  )}
                </motion.button>
                <span className="icon-btn" aria-hidden />
              </div>
            </div>
          )}
          {v.error && <div className="small amber">{v.error}</div>}
        </div>
      </div>
    </div>
  );
}

function Tools({ runs }: { runs: ToolRun[] }) {
  return (
    <div className="tools-run">
      {runs.map((r) => (
        <span key={r.id} className={`tool-chip ${r.status}`} title={r.message ?? ""}>
          <span className="dot" />
          {pretty(r.tool)}
          <span className="dim">· {STATUS_LABEL[r.status] ?? r.status}</span>
        </span>
      ))}
    </div>
  );
}
