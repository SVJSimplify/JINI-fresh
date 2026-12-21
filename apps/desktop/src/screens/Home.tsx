import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { client, type ChatMessage, type SessionInfo } from "../api";
import { useCoreEvent, useStatus } from "../hooks";
import { setPrefs, usePrefs } from "../prefs";
import { briefReply, voice, useVoice } from "../voice";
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
      setLive([]);
      try {
        const r = await client.handle(q, current || undefined);
        const out = r.reply ?? r.text ?? JSON.stringify(r);
        push("jini", out, liveRef.current);
        setLive([]);
        if (r.sessionId && r.sessionId !== current) setCurrent(r.sessionId);
        void refresh();
        if (prefsRef.current.voiceReply) voice.speak(briefReply(out, prefsRef.current.address));
      } catch (e) {
        push("sys", `Error: ${(e as Error).message}`);
      } finally {
        setBusy(false);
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

  const newChat = async () => {
    const s = await client.newSession();
    setCurrent(s.id);
    setLines([]);
    void refresh();
  };

  const listening = v.mode === "command";
  const orb: OrbState = status !== "connected" ? "offline" : listening ? "listening" : busy ? "thinking" : v.speaking ? "speaking" : "idle";
  const core = v.core;

  return (
    <div className="chat-layout">
      <aside className="chats" aria-label="Chats">
        <motion.button className="btn primary" whileTap={{ scale: 0.95 }} onClick={() => void newChat()} disabled={status !== "connected"}>
          + New chat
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

      <div className="hud">
        <div className="hud-orb">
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
              {core.state === "loading" && <span className="small">Loading voice models…</span>}
              {core.state === "error" && <span className="small amber">Voice error: {core.error}</span>}
            </div>
          )}

          <div className="log" aria-live="polite" aria-label="Conversation">
            {lines.length === 0 && !busy && <div className="card-ln empty-ln small">{status === "connected" ? "Ask me anything, or tap the mic." : "Core offline. Link a token in Settings."}</div>}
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
                  <span className="typing" aria-label="Thinking">
                    <i />
                    <i />
                    <i />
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
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              className={`btn ${listening ? "on" : ""}`}
              onClick={() => (listening ? voice.stopListening() : voice.listenOnce())}
              disabled={!v.sttSupported}
              aria-pressed={listening}
              aria-label={listening ? "Stop listening" : "Start voice input"}
              title={v.sttSupported ? "Voice input" : "Download the voice models first"}
            >
              {listening ? "Stop" : "Mic"}
            </motion.button>
            <motion.button type="submit" whileTap={{ scale: 0.92 }} className="btn primary" disabled={busy || !text.trim()}>
              Send
            </motion.button>
            <label className="tgl small" title="Spoken replies">
              <input type="checkbox" checked={prefs.voiceReply} onChange={(e) => setPrefs({ voiceReply: e.target.checked })} />
              <span>Voice</span>
            </label>
          </form>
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
