import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { client, type ChatMessage, type SessionInfo } from "../api";
import { useCoreEvent, useStatus } from "../hooks";
import { Echo } from "../components/Echo";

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

interface Todo {
  text: string;
  status: "pending" | "in_progress" | "completed";
}

interface SlashCommand {
  name: string;
  description: string;
  source: string;
}

const STATUS_LABEL: Record<string, string> = {
  running: "running",
  ok: "done",
  failed: "failed",
  rejected_args: "bad input",
  denied: "not allowed",
  not_possible: "can't do here",
  unknown_tool: "unknown tool"
};

// Starters are things Jini's own tools can do today.
const STARTERS = ["Open YouTube and search for lo-fi beats", "What's on the page in my browser?", "Remind me every Friday at 5 to send the report"];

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
const ease = [0.22, 1, 0.36, 1] as const;

export function Home() {
  const status = useStatus();
  const online = status === "connected";
  const [lines, setLines] = useState<Line[]>([]);
  const [live, setLive] = useState<ToolRun[]>([]);
  const liveRef = useRef<ToolRun[]>([]);
  liveRef.current = live;
  const [stream, setStream] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [current, setCurrent] = useState<string>("");
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [pick, setPick] = useState(0);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [mode, setMode] = useState<"act" | "plan">("act");
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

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
    if (!online) return;
    void refresh().then((r) => (r.current ? open(r.current) : undefined), () => undefined);
    void client.call<SlashCommand[]>("commands.list").then(setCommands, () => setCommands([]));
    void client.call<{ mode: "act" | "plan" }>("agent.engine.get").then((r) => setMode(r.mode), () => undefined);
  }, [online, refresh, open]);

  useEffect(() => {
    if (!online || !current) return setTodos([]);
    void client.call<Todo[]>("todos.get", { sessionId: current }).then(setTodos, () => setTodos([]));
  }, [online, current]);

  const switchMode = (m: "act" | "plan") => {
    setMode(m);
    void client.call("agent.engine.set", { mode: m }).catch(() => undefined);
  };

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [lines, live, stream]);

  const push = useCallback((role: Line["role"], t: string, tools: ToolRun[] = []) => setLines((l) => [...l, { id: `l${nid++}`, role, text: t, tools }]), []);

  useCoreEvent((e) => {
    if (e.type === "todos.updated" && e.sessionId === current) {
      setTodos(e.todos as Todo[]);
      return;
    }
    if (e.type === "plugins.changed") {
      void client.call<SlashCommand[]>("commands.list").then(setCommands, () => undefined);
      return;
    }
    if (e.type === "message.delta" && typeof e.text === "string") {
      setStream((s) => s + e.text);
      return;
    }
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
      if (!online) {
        push("sys", "Jini's core is offline, so the message wasn't sent");
        return;
      }
      setBusy(true);
      setLive([]);
      setStream("");
      try {
        const r = await client.handle(q, current || undefined);
        push("jini", r.reply ?? r.text ?? JSON.stringify(r), liveRef.current);
        setLive([]);
        if (r.sessionId && r.sessionId !== current) setCurrent(r.sessionId);
        void refresh();
      } catch (e) {
        push("sys", `Error: ${(e as Error).message}`);
      } finally {
        setBusy(false);
        setStream("");
        setTimeout(() => input.current?.focus(), 0);
      }
    },
    [busy, push, online, current, refresh]
  );

  const newChat = async () => {
    const s = await client.newSession();
    setCurrent(s.id);
    setLines([]);
    void refresh();
    input.current?.focus();
  };

  // Slash commands come from installed plugins. Typing "/" lists them.
  const slash = useMemo(() => {
    const m = /^\/([\w:-]*)$/.exec(text.trim());
    if (!m) return [];
    return commands.filter((c) => c.name.toLowerCase().includes(m[1]!.toLowerCase())).slice(0, 6);
  }, [text, commands]);
  useEffect(() => setPick(0), [slash.length]);

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slash.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setPick((p) => (p + (e.key === "ArrowDown" ? 1 : slash.length - 1)) % slash.length);
      return;
    }
    if (slash.length && (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey))) {
      e.preventDefault();
      setText(`/${slash[pick]!.name} `);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send(text);
    }
  };

  const mood = !online ? "offline" : busy ? "thinking" : "idle";
  const empty = lines.length === 0 && !busy;
  const title = sessions.find((s) => s.id === current)?.title;

  return (
    <div className="chat-layout">
      <aside className="chats" aria-label="Chats">
        <button className="btn new-chat" onClick={() => void newChat()} disabled={!online}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          New chat
        </button>
        {sessions.length > 0 && <div className="chats-label">Recent</div>}
        {sessions.map((s) => (
          <button key={s.id} className={`chat-item ${s.id === current ? "act" : ""}`} onClick={() => void open(s.id)} title={s.title}>
            {s.title}
          </button>
        ))}
      </aside>

      <section className="convo">
        {empty ? (
          <motion.div className="intro" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease }}>
            <div className="intro-echo">
              <Echo size={168} mood={mood} wake label="Echo, Jini's genie" />
            </div>
            <div className="intro-copy">
              <h1>{online ? "What should I do on this PC?" : "Jini's core is offline"}</h1>
              <p>{online ? "I open apps, work in your browser and on screen, and remember what you tell me. Type / for plugin commands." : "Link a core token in Settings to start."}</p>
              {online && (
                <div className="starters">
                  {STARTERS.map((s) => (
                    <button key={s} className="starter" onClick={() => void send(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        ) : (
          <>
            <header className="presence">
              <Echo size={40} mood={mood} />
              <div className="presence-text">
                <b>{title ?? "Jini"}</b>
                <span className="dim small">{mood === "offline" ? "Offline" : busy ? "Working on it" : mode === "plan" ? "Planning only, no actions" : "Ready"}</span>
              </div>
              <ModeSwitch mode={mode} onChange={switchMode} disabled={!online || busy} />
            </header>
            {todos.length > 0 && (
              <ol className="todos" aria-label="Jini's plan">
                {todos.map((t, i) => (
                  <li key={i} className={`todo todo-${t.status}`}>
                    <span className="todo-box" aria-hidden />
                    {t.text}
                  </li>
                ))}
              </ol>
            )}
            <div className="log" aria-live="polite" aria-label="Conversation">
              <AnimatePresence initial={false}>
                {lines.map((l) => (
                  <motion.div key={l.id} className={`msg msg-${l.role}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease }}>
                    <span className="tx">{l.text}</span>
                    {l.tools.length > 0 && <Tools runs={l.tools} />}
                  </motion.div>
                ))}
              </AnimatePresence>
              {busy && (
                <div className="msg msg-jini">
                  {stream && <span className="tx">{stream}</span>}
                  {live.length ? <Tools runs={live} /> : !stream && <span className="dim small">Working on it</span>}
                </div>
              )}
              <div ref={end} />
            </div>
          </>
        )}

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          {slash.length > 0 && (
            <div className="slash" role="listbox" aria-label="Commands">
              {slash.map((c, i) => (
                <button
                  type="button"
                  key={c.name}
                  role="option"
                  aria-selected={i === pick}
                  className={`slash-item ${i === pick ? "on" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setText(`/${c.name} `);
                    input.current?.focus();
                  }}
                >
                  <span className="slash-name">/{c.name}</span>
                  <span className="dim small slash-desc">{c.description}</span>
                  <span className="faint small">{c.source}</span>
                </button>
              ))}
            </div>
          )}
          <textarea
            ref={input}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            placeholder={online ? "Message Jini" : "Core offline"}
            aria-label="Message"
            disabled={busy || !online}
            autoFocus
          />
          <button type="submit" className="send-btn" disabled={busy || !text.trim() || !online} aria-label="Send">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
          </button>
        </form>
      </section>
    </div>
  );
}

function ModeSwitch({ mode, onChange, disabled }: { mode: "act" | "plan"; onChange: (m: "act" | "plan") => void; disabled: boolean }) {
  return (
    <div className="mode" role="radiogroup" aria-label="Mode">
      {(["act", "plan"] as const).map((m) => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => onChange(m)} disabled={disabled} title={m === "plan" ? "Plan first: Jini looks things up and writes a plan, but changes nothing" : "Act: Jini carries out what you ask"}>
          {m === "act" ? "Act" : "Plan"}
        </button>
      ))}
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
          <span className="faint">{STATUS_LABEL[r.status] ?? r.status}</span>
        </span>
      ))}
    </div>
  );
}
