import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { useToast } from "@astryxdesign/core/Toast";
import { Markdown } from "@astryxdesign/core/Markdown";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { ArrowDown, ArrowUp, AudioLines, Check, ChevronDown, ChevronRight, Copy, Ellipsis, ListChecks, Mic, Minus, Paperclip, PanelRight, Pencil, Plus, RotateCcw, Slash, Sparkles, Square, Trash2, Volume2, X, MessageSquare, Orbit } from "lucide-react";
import { client, type PermissionRequest } from "../api";
import * as chats from "../chat";
import type { Chat, Line, Live, Mode, Todo } from "../chat";
import { Approval } from "../components/Approval";
import { Beside, useBeside } from "../components/Beside";
import { Brain, modelName } from "../components/Brain";
import { useChatDialogs } from "../components/ChatDialogs";
import { Echo, SPOUT, type EchoMood } from "../components/Echo";
import { DropHere, FileChips, useFiles } from "../components/Files";
import { ease, when } from "../components/Page";
import { JobCard } from "../components/Jobs";
import { Smoke } from "../components/Smoke";
import { Steps } from "../components/Steps";
import { Dictating, VoiceBar, VoiceSetup, VoiceTrouble } from "../components/Voice";
import { useGlowIn, useSteady } from "../flow";
import { isTauri, plain, useAct, useCoreEvent, useOnline, useRpc, useStatus } from "../hooks";
import { isOpen, useJobs } from "../jobs";
import { Hud } from "../hud/Hud";
import { go } from "../nav";
import { Mission } from "../hud/Mission";
import { putAway, useMission } from "../hud/watching";
import { AtWork } from "./Terminal";
import * as voice from "../voice";
import { t, useLight, useLook } from "../look";
import { Scene } from "../scenes/Scene";

interface SlashCommand {
  name: string;
  description: string;
  source: string;
}

/** The panel on the right can be put away. */
const kept = () => {
  try {
    return localStorage.getItem("beside.shut") === "1";
  } catch {
    return false;
  }
};

export function Home({ queue, drop }: { queue: PermissionRequest[]; drop: (id: string) => void }) {
  const online = useOnline();
  const { chat, current, mode, hasModel, sessions } = chats.useChats();
  const live = chat.live;
  const empty = chat.lines.length === 0 && !live;
  const mood: EchoMood = !online ? "offline" : live ? "thinking" : "idle";
  const beside = useBeside();
  const [shut, setShut] = useState(kept);
  const can = online && hasModel !== false && beside.any;
  const flip = () => {
    setShut(!shut);
    try {
      localStorage.setItem("beside.shut", shut ? "0" : "1");
    } catch {
      /* only a convenience */
    }
  };
  const fresh = !online || hasModel === false;
  // One puff of smoke each time a reply lands.
  const [puff, setPuff] = useState(0);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !live) setPuff((n) => n + 1);
    was.current = !!live;
  }, [!!live]);
  const { start, channel, dialogs } = useChatDialogs();
  const session = sessions.find((s) => s.id === current);
  const v = voice.useVoice();
  const talking = v.state !== "off" && v.mode === "talk";
  // By voice one looks at Jini, not at a list of messages. The chat is one press away.
  const [asChat, setAsChat] = useState(false);
  useEffect(() => {
    if (!talking) setAsChat(false);
  }, [talking]);
  const jobs = useJobs() ?? [];
  const watched = useMission(jobs, current, talking);
  const mission = !fresh && !asChat ? watched : undefined;
  const side = can && !shut && !empty && !mission;
  // The main chat never ends, so after a while without a word the ring is back, with the chat one press away.
  const [view, setView] = useState<"" | "ring" | "chat">("");
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const said = chat.lines.at(-1)?.at ?? 0;
  useEffect(() => setView(""), [current, chat.lines.length]);
  const calm = session?.kind === "main" && !live && !empty && chat.loaded && (view === "ring" || (view === "" && Date.now() - said > 20 * 60_000));
  const hud = !fresh && (!!mission || empty || calm || (talking && !asChat));
  // Once it is over, the next thing said belongs to the chat again.
  const asks = chat.lines.filter((l) => l.role === "you").length;
  const over = !!mission && !isOpen(mission);
  const before = useRef(asks);
  useEffect(() => {
    if (asks > before.current && over && !talking) putAway();
    before.current = asks;
  }, [asks]);
  const asked = queue.length > 0 || jobs.some((j) => j.state === "waiting" && (j.asks || j.draft));
  const box = useTyping(current, hud && !talking);
  const look = useLook();
  const boxed = look.home === "box";
  // The roads are dark, so they would swallow dark words.
  const scene = !useLight() && (look.scene !== "none" || look.snow);
  const quiet = hud && !mission && !boxed && !talking && !box.open && !asked && !v.error;
  return (
    <div className={`home${empty ? " home-empty" : ""}${hud ? " home-hud" : ""}${mission ? " home-mission" : ""}${hud && boxed && !talking ? " home-box" : ""}${side ? " home-side" : ""}${scene ? " home-scene" : ""}`}>
      {scene && <Scene dim={!hud && !empty} />}
      <header className={`chat-bar${empty ? "" : " chat-bar-on"}`}>
        {session && (!empty || session.kind === "channel") && (
          <>
            <h1 title={session.purpose || session.title}>{session.kind === "channel" && <span className="hash" aria-hidden>#</span>}{session.title}</h1>
            {session.purpose && <p className="chat-for">{session.purpose}</p>}
            <DropdownMenu
              renderTrigger={(p) => <button {...p} className="tool" aria-label="Options for this chat" title="Options"><Ellipsis size={17} /></button>}
              alignment="start"
              items={[
                ...(session.kind === "main" ? [] : [{ label: session.kind === "channel" ? "Change" : "Rename", icon: <Pencil size={16} />, onClick: () => (session.kind === "channel" ? channel(session) : start("rename", session)) }]),
                { label: "Copy the whole chat", icon: <Copy size={16} />, onClick: () => void navigator.clipboard?.writeText(chat.lines.filter((l) => l.role !== "note").map((l) => `${l.role === "you" ? "You" : "Jini"}: ${l.text}`).join("\n\n")) },
                ...(session.kind === "main" ? [] : [{ type: "divider" as const }, { label: "Delete", icon: <Trash2 size={16} />, variant: "destructive" as const, onClick: () => start("delete", session) }])
              ]}
            />
          </>
        )}
        <span className="grow" />
        {calm && !talking && !mission && (
          <button className="tool tool-chat" onClick={() => setView("chat")}>
            <MessageSquare size={16} aria-hidden /> Show the chat
          </button>
        )}
        {session?.kind === "main" && !empty && !hud && !fresh && (
          <button className="tool" onClick={() => setView("ring")} title="Back to the ring" aria-label="Back to the ring">
            <Orbit size={17} />
          </button>
        )}
        {can && !empty && !mission && (
          <button className={`tool tool-side${side ? " on" : ""}`} onClick={flip} aria-pressed={side} title={side ? "Hide what is going on" : "Show what is going on"} aria-label="What is going on">
            <PanelRight size={17} />
          </button>
        )}
      </header>
      <AnimatePresence mode="popLayout" initial={false}>
        {mission ? (
          <Mission key={mission.id} job={mission} says={talking ? undefined : chat.live?.text.trim().split("\n").at(-1) || chat.lines.filter((l) => l.role === "jini").at(-1)?.text.trim().split("\n")[0]} onChat={() => (putAway(), talking && setAsChat(true))}>
            {mission.answer && <Words text={mission.answer} />}
          </Mission>
        ) : hud ? (
          <Hud key="hud" chat={chat} typing={box.open || boxed} onType={box.show} onTalk={() => window.dispatchEvent(new CustomEvent("voice-ready", { detail: "talk" }))} onChat={empty ? undefined : () => (setAsChat(true), setView("chat"))} />
        ) : empty ? (
          <motion.div key="hero" className="hero" exit={{ opacity: 0, y: -16 }} transition={{ duration: t(0.44), ease }}>
            <Hero mood={mood} hasModel={hasModel} puff={puff} />
          </motion.div>
        ) : (
          <motion.div key={current} className="thread" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.37), ease }}>
            <Thread chat={chat} />
          </motion.div>
        )}
      </AnimatePresence>
      {/* One box for both: with the first message it glides from the middle of the room to its place at the bottom. */}
      <motion.div layout="position" className={`dock-slot${quiet ? " dock-away" : ""}`} inert={quiet} transition={{ type: "spring", stiffness: 320, damping: 36, mass: 0.9 }}>
        <Dock key={current} current={current} chat={chat} mode={mode} empty={empty} queue={queue} drop={drop} />
      </motion.div>
      {side && <Beside {...beside} />}
      {dialogs}
      <VoiceSetup onReady={(m) => window.dispatchEvent(new CustomEvent("voice-ready", { detail: m }))} />
    </div>
  );
}

/**
 * On the first screen the message box stays out of sight until somebody wants to write: a key, a file, words put
 * there from elsewhere, or the button. It goes away again when it is left empty.
 */
function useTyping(id: string, on: boolean) {
  const [open, setOpen] = useState(() => !!chats.draft(id) || chats.filesFor(id).length > 0);
  const show = () => {
    setOpen(true);
    // The box can take the keyboard once it is no longer inert.
    window.setTimeout(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus(), 0);
  };
  useEffect(() => setOpen(!!chats.draft(id) || chats.filesFor(id).length > 0), [id]);
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open], .focus-veil") || document.querySelector(".stage-in[hidden]")) return;
      if (e.key === "Escape" && at.closest?.(".composer") && !chats.draft(id)) return at.blur();
      if (e.key.length !== 1 || at.matches?.("input, textarea, [contenteditable]") || (e.key === " " && at.matches?.("button, a"))) return;
      const el = document.querySelector<HTMLTextAreaElement>(".composer textarea");
      const slot = el?.closest<HTMLElement>(".dock-slot");
      if (!el || !slot) return;
      // Right away, so the letter that was pressed lands in it.
      slot.inert = false;
      el.focus();
      setOpen(true);
    };
    const onOut = (e: FocusEvent) => {
      const slot = (e.target as HTMLElement).closest?.(".dock-slot");
      if (!slot || slot.contains(e.relatedTarget as Node | null)) return;
      // A menu of the box, or the window for choosing files, is still part of writing.
      window.setTimeout(() => {
        if (document.hasFocus() && !slot.contains(document.activeElement) && document.activeElement === document.body && !chats.draft(id) && !chats.filesFor(id).length) setOpen(false);
      }, 160);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("focusout", onOut);
    window.addEventListener("compose", show);
    window.addEventListener("files-coming", show);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focusout", onOut);
      window.removeEventListener("compose", show);
      window.removeEventListener("files-coming", show);
    };
  }, [id, on]);
  return { open, show };
}

/** Before Jini can answer: no model yet, or its core is not running. */
function Hero({ mood, hasModel, puff }: { mood: EchoMood; hasModel: boolean | null; puff: number }) {
  const echo = useRef<HTMLSpanElement>(null);
  const status = useStatus();
  const online = status === "connected";
  const wrong = status === "unauthorized";
  const fresh = online && hasModel === false;
  return (
    <>
      <Smoke from={echo} spot={SPOUT} mood={mood} puff={puff} lean={-0.95} />
      <div className="hero-echo">
        <Echo ref={echo} size={250} mood={mood} rise label="Echo, Jini's genie, rising from a lamp" />
      </div>
      <div className="hero-text">
        <h1>{wrong ? "The core turned down this token" : !online ? "The lamp's gone cold" : "Hi, I'm Jini"}</h1>
        <p>
          {wrong
            ? "Paste the token the core printed when it started"
            : !online
              ? "Jini's core isn't running. I'll be back the moment it is"
              : "I open apps, work on websites and look after bigger jobs in the background. One choice and we can start"}
        </p>
        {wrong && (
          <div>
            <Button label="Connection settings" variant="primary" onClick={() => go("advanced")} />
          </div>
        )}
        {fresh && <Brain first />}
      </div>
    </>
  );
}

/** Sticks to the newest text only while the person is already at the bottom. */
function Thread({ chat }: { chat: Chat }) {
  const box = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  /** Set when the person sends: the view goes to the end once, wherever it was. */
  const fresh = useRef(true);
  const [away, setAway] = useState(false);
  const last = chat.lines.at(-1);

  const down = (smooth: boolean) => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: smooth ? "smooth" : "instant" });
  /** Size of the text and of the window onto it at the last look. */
  const was = useRef({ text: 0, view: 0 });
  const mine = last?.role === "you" ? last.id : "";
  useLayoutEffect(() => {
    stuck.current = true;
    fresh.current = true;
  }, [mine]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // Text can arrive faster than scroll events, so look at where the person really is. Compare with the
    // old view size: the plan opening makes the view shorter, which is not the person scrolling away.
    if (was.current.text && was.current.text - el.scrollTop - was.current.view > 48 && !fresh.current) stuck.current = false;
    fresh.current = false;
    if (stuck.current) down(false);
    setAway(!stuck.current);
    was.current = { text: el.scrollHeight, view: el.clientHeight };
  }, [chat.lines, chat.live?.text, chat.live?.items, chat.todos]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (stuck.current) down(false);
      was.current = { text: el.scrollHeight, view: el.clientHeight };
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <>
      <div
        ref={box}
        className="log"
        tabIndex={0}
        role="log"
        aria-label="Conversation"
        onScroll={(e) => {
          const el = e.currentTarget;
          stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          setAway(!stuck.current);
        }}
      >
        <div className="log-in">
          {chat.lines.map((l, i) => (
            <Fragment key={l.id}>
              <Message l={l} last={!chat.live && i === chat.lines.length - 1} before={chat.lines.slice(0, i).filter((x) => x.role === "you").at(-1)} />
              {l.id === chat.foldedUpTo && <p className="folded">Jini keeps a summary of everything above, so there is room to go on. Nothing is deleted</p>}
            </Fragment>
          ))}
          {chat.live && <Writing live={chat.live} />}
        </div>
      </div>
      <AnimatePresence>
        {away && (
          <motion.div className="to-end" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: t(0.31), ease }}>
            <IconButton label="Jump to the latest message" icon={<ArrowDown size={16} />} elevation="med" onClick={() => down(true)} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

const openLink = (href: string): void | false => {
  if (!isTauri()) return;
  // Inside the app a link would replace Jini itself, so the core hands it to the browser.
  void client.call("link.open", { url: href }).catch(() => undefined);
  return false;
};

/** "96. That's twelve times eight" is an answer, not point 96 of a list. */
const plainStart = (t: string) => t.replace(/^(\d+)\.(?= )/, (m, n: string) => (n !== "1" && !/^\d+\. /m.test(t.slice(m.length)) ? `${n}\\.` : m));

function Words({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <Markdown className="md" isStreaming={streaming} contentWidth="100%" headingLevelStart={3} autolink="gfm" onLinkClick={openLink}>
      {plainStart(text)}
    </Markdown>
  );
}

function Act({ icon: I, label, onClick, done }: { icon: typeof Copy; label: string; onClick: () => void; done?: boolean }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      className="mini"
      title={label}
      aria-label={label}
      onClick={() => {
        onClick();
        if (!done) return;
        setOk(true);
        window.setTimeout(() => setOk(false), 1300);
      }}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={ok ? "ok" : "do"} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={{ duration: t(0.2) }}>
          {ok ? <Check size={15} /> : <I size={15} strokeWidth={1.7} />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

const copy = (t: string) => void navigator.clipboard?.writeText(t);

function Message({ l, last, before }: { l: Line; last: boolean; before?: Line }) {
  const id = chats.useChats().current;
  return (
    <motion.article className={`msg msg-${l.role}${last ? " msg-last" : ""}`} initial={{ opacity: 0, y: l.role === "you" ? 18 : 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: t(0.51), ease }}>
      {l.items.length > 0 && <Steps items={l.items} />}
      {l.role === "jini" ? <Words text={l.text} /> : (
        <>
          {!!l.files?.length && <FileChips files={l.files} />}
          <p className="bubble">{l.text}</p>
        </>
      )}
      {l.role !== "note" && l.text && (
        <div className="acts">
          {l.role === "you" ? (
            <>
              {l.at && <small>{when(l.at)}</small>}
              <Act icon={RotateCcw} label="Ask again" onClick={() => void chats.send(l.text)} />
              <Act icon={Pencil} label="Change and ask again" onClick={() => window.dispatchEvent(new CustomEvent("compose", { detail: { id, text: l.text } }))} />
              <Act icon={Copy} label="Copy" done onClick={() => copy(l.text)} />
            </>
          ) : (
            <>
              <Act icon={Copy} label="Copy" done onClick={() => copy(l.text)} />
              <Act icon={Volume2} label="Read aloud" onClick={() => void voice.aloud(l.text)} />
              {last && before && <Act icon={RotateCcw} label="Try again" onClick={() => void chats.send(before.text)} />}
            </>
          )}
        </div>
      )}
    </motion.article>
  );
}

function Writing({ live }: { live: Live }) {
  const text = useSteady(live.text);
  const box = useRef<HTMLDivElement>(null);
  useGlowIn(box, text.length, true);
  return (
    <article className="msg msg-jini msg-now">
      {live.items.length > 0 ? <Steps items={live.items} live since={live.startedAt} /> : !text && <span className="embers" role="status" aria-label="Thinking"><i /><i /></span>}
      {text && <div ref={box}><Words text={text} streaming /></div>}
    </article>
  );
}

function Plan({ todos }: { todos: Todo[] }) {
  const done = todos.filter((t) => t.status === "completed").length;
  const [open, setOpen] = useState(done < todos.length);
  const now = todos.find((t) => t.status === "in_progress");
  const over = done === todos.length;
  useEffect(() => setOpen(!over), [over]);
  return (
    <motion.section className="plan" aria-label="Jini's plan" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: t(0.48), ease }}>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronRight size={15} className={open ? "turned" : ""} aria-hidden />
        <span>{over ? "Plan finished" : open || !now ? "Plan" : now.text}</span>
        <small>
          {done} of {todos.length}
        </small>
        <i className="plan-bar" aria-hidden>
          <b style={{ transform: `scaleX(${done / todos.length})` }} />
        </i>
      </button>
      {open && (
        <ol>
          {todos.map((t, i) => (
            <li key={`${i}${t.text}`} className={`todo todo-${t.status}`}>
              <span aria-hidden>{t.status === "completed" ? <Check size={12} strokeWidth={2.6} /> : t.status === "in_progress" ? <Minus size={12} strokeWidth={2.6} /> : null}</span>
              {t.text}
            </li>
          ))}
        </ol>
      )}
    </motion.section>
  );
}

function Dock({ chat, current, mode, empty, queue, drop }: { chat: Chat; current: string; mode: Mode; empty: boolean; queue: PermissionRequest[]; drop: (id: string) => void }) {
  const online = useOnline();
  const live = chat.live;
  const { hasModel } = chats.useChats();
  const jobs = (useJobs() ?? []).filter((j) => isOpen(j) && j.sessionId === current).slice(0, 3).reverse();
  const says = !online ? "Jini is not running right now. You can write again once it is back" : hasModel === false && !empty ? "Choose a language model in Settings first" : "";
  // A finished plan stays up for the reply that finished it, then makes room.
  const planned = chat.todos.some((t) => t.status !== "completed") || !!live || chat.lines.at(-1)?.items.some((t) => t.kind === "tool" && t.tool === "todo_write");
  return (
    <div className="dock">
      <AnimatePresence initial={false}>
        {jobs.map((j, i) => (
          <JobCard key={j.id} job={j} folded={i > 0} />
        ))}
      </AnimatePresence>
      {chat.todos.length > 0 && !empty && planned && <Plan todos={chat.todos} />}
      <AtWork />
      <Approval queue={queue} drop={drop} docked />
      {says && <p className="dock-says" role="status">{says}</p>}
      <VoiceTrouble />
      <Composer chat={chat} id={current} mode={mode} tall={empty} />
    </div>
  );
}

function Composer({ chat, id, mode, tall }: { chat: Chat; id: string; mode: Mode; tall: boolean }) {
  const v = voice.useVoice();
  const act = useAct();
  const online = useOnline();
  const [text, put] = useState(() => chats.draft(id));
  const setText = (t: string) => {
    chats.setDraft(id, t);
    put(t);
  };
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [pick, setPick] = useState(0);
  const [shut, setShut] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const f = useFiles(id, (problem) => toast({ body: problem, type: "error", isAutoHide: true, uniqueID: problem }));
  const ready = !!text.trim() || f.files.length > 0;
  const live = !!chat.live;
  /** News from the background waits while somebody types. Said again now and then, because it runs out. */
  const told = useRef(0);
  const typing = (on: boolean) => {
    if (on === told.current > 0 && (!on || Date.now() - told.current < 8000)) return;
    told.current = on ? Date.now() : 0;
    void client.call("talk.state", { busy: on }).catch(() => undefined);
  };
  useEffect(() => () => typing(false), []);

  const load = () => void client.call<SlashCommand[]>("commands.list").then(setCommands, () => setCommands([]));
  useEffect(() => {
    if (online) load();
  }, [online]);
  useCoreEvent((e) => {
    if (e.type === "plugins.changed") load();
  });

  // Slash commands come from installed plugins. Typing "/" lists them.
  const menu = useMemo(() => {
    const m = /^\/([\w:-]*)$/.exec(text);
    if (!m || shut) return [];
    const q = m[1]!.toLowerCase();
    const hits = commands.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 7);
    // A command typed in full is ready to send, not to be completed again.
    return hits.length === 1 && hits[0]!.name.toLowerCase() === q ? [] : hits;
  }, [text, commands, shut]);
  useEffect(() => setPick(0), [menu.length, text]);

  // Speaking: into the box, or a conversation.
  const now = useRef(text);
  now.current = text;
  const dictating = v.state !== "off" && v.mode === "dictate";
  const talk = (m: voice.VoiceMode) =>
    void voice.start(m, id, (said) => {
      setText(`${now.current.trimEnd()}${now.current.trim() ? " " : ""}${said}`);
      input.current?.focus();
    });
  useEffect(() => {
    const ready = (e: Event) => talk((e as CustomEvent<voice.VoiceMode>).detail);
    const put = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; text: string }>).detail;
      if (d.id !== id) return;
      setText(d.text);
      input.current?.focus();
    };
    window.addEventListener("voice-ready", ready);
    window.addEventListener("compose", put);
    return () => {
      window.removeEventListener("voice-ready", ready);
      window.removeEventListener("compose", put);
    };
  }, [id]);
  // The microphone never stays on in a chat nobody looks at any more.
  useEffect(() => () => voice.stop(), []);
  // The box grows with what is written.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
  }, [text, tall, v.state === "off"]);

  const send = () => {
    // Sent too early, the message would go without its file.
    if (!ready || !online || f.busy) return;
    if (dictating) voice.stop();
    void chats.send(text, id, f.files);
    f.clear();
    setText("");
    typing(false);
  };
  const take = (c: SlashCommand) => {
    setText(`/${c.name} `);
    input.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && dictating) return voice.stop();
    if (menu.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        return setPick((p) => (p + (e.key === "ArrowDown" ? 1 : menu.length - 1)) % menu.length);
      }
      if ((e.key === "Tab" && !e.shiftKey) || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        return take(menu[pick]!);
      }
      if (e.key === "Escape") return setShut(true);
    } else if (e.key === "Escape" && live) return void act(() => chats.stop());
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="composer-wrap">
      <DropHere on={f.over} />
      <AnimatePresence>
        {chat.queued && (
          <motion.div className="queued" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: t(0.34), ease }}>
            <span>Next</span>
            <p>{chat.queued}</p>
            <IconButton label="Don't send it" icon={<X size={14} />} size="sm" variant="ghost" onClick={() => chats.unqueue()} />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence mode="popLayout" initial={false}>
      {v.state !== "off" && v.mode === "talk" ? <VoiceBar key="voice" /> : (
      <form
        key="write"
        className={`composer${tall || f.files.length || f.busy ? " composer-tall" : ""}${dictating ? " composer-dictating" : ""}`}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        onClick={() => input.current?.focus()}
      >
        {menu.length > 0 && (
          <ul className="slash" role="listbox" aria-label="Commands" id="slash-menu">
            {menu.map((c, i) => (
              <li
                key={`${c.source}:${c.name}`}
                id={`slash-${i}`}
                role="option"
                aria-selected={i === pick}
                onMouseMove={() => setPick(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  take(c);
                }}
              >
                <code>/{c.name}</code>
                <span>{c.description}</span>
                <small>{c.source}</small>
              </li>
            ))}
          </ul>
        )}
        <FileChips files={f.files} busy={f.busy} onDrop={f.drop} />
        <input ref={chooser} type="file" multiple hidden onChange={(e) => (void f.add([...(e.target.files ?? [])]), (e.target.value = ""))} />
        <textarea
          ref={input}
          onPaste={(e) => {
            const got = [...e.clipboardData.files];
            // Copied from Word, a text comes with a picture of itself.
            if (!got.length || e.clipboardData.types.includes("text/plain")) return;
            e.preventDefault();
            void f.add(got);
          }}
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setShut(false);
            typing(!!e.target.value.trim());
          }}
          onKeyDown={onKey}
          placeholder={!online ? "Waiting for the core" : dictating ? (v.heard || (v.state === "waking" ? "Waking up" : "Listening")) : live ? "Add the next thing" : tall ? "What can I do for you?" : "Reply"}
          aria-label="Message"
          aria-controls={menu.length ? "slash-menu" : undefined}
          aria-activedescendant={menu.length ? `slash-${pick}` : undefined}
          disabled={!online}
          autoFocus={chats.hasModel() !== false && !tall}
        />
        <div className="composer-bar">
          <DropdownMenu
            renderTrigger={(p) => <button {...p} type="button" className="tool" aria-label="Add and more" title="Add and more" disabled={!online}><Plus size={19} strokeWidth={1.8} /></button>}
            alignment="start"
            placement="above"
            items={[
              { label: "Add files or pictures", icon: <Paperclip size={17} />, onClick: () => chooser.current?.click() },
              { label: mode === "plan" ? "Do it right away" : "Plan first, then ask me", icon: <ListChecks size={17} />, isDisabled: live, onClick: () => void act(() => chats.setMode(mode === "plan" ? "act" : "plan")) },
              { label: "Commands", icon: <Slash size={17} />, isDisabled: !commands.length, onClick: () => (setText("/"), setShut(false), window.setTimeout(() => input.current?.focus(), 60)) }
            ]}
          />
          <span className="grow" />
          {dictating ? (
            <Dictating onDone={voice.stop} />
          ) : (
            <button type="button" className="tool" onPointerEnter={voice.warm} onClick={() => talk("dictate")} disabled={!online} title="Dictate" aria-label="Dictate"><Mic size={18} strokeWidth={1.8} /></button>
          )}
          {!dictating && !live && <button type="button" className="tool" onPointerEnter={voice.warm} onClick={() => talk("talk")} disabled={!online} title="Talk with Jini" aria-label="Talk with Jini"><AudioLines size={19} strokeWidth={1.8} /></button>}
          <AnimatePresence initial={false} mode="popLayout">
            {live && !ready ? (
              <motion.button key="stop" type="button" className="go go-stop" onClick={() => void act(() => chats.stop())} title="Stop (Esc)" aria-label="Stop" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }} transition={{ duration: t(0.27), ease }}><Square size={12} fill="currentColor" /></motion.button>
            ) : ready ? (
              <motion.button key="go" type="submit" className="go" disabled={!online || f.busy} title={live ? "Send after this (Enter)" : "Send (Enter)"} aria-label={live ? "Send after this" : "Send"} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }} transition={{ duration: t(0.27), ease }}><ArrowUp size={18} strokeWidth={2.3} /></motion.button>
            ) : null}
          </AnimatePresence>
        </div>
      </form>
      )}
      </AnimatePresence>
      <div className="under">
        <span>{tall ? "" : "Jini can make mistakes. It asks before anything serious"}</span>
        <Model />
        <DropdownMenu
          renderTrigger={(p) => <button {...p} type="button" className="under-pick" disabled={!online || live} title="How Jini goes to work">{mode === "plan" ? "Plan first" : "Auto"}<ChevronDown size={14} aria-hidden /></button>}
          alignment="end"
          placement="above"
          items={[
            { label: "Auto", description: "Does it right away, asks before anything serious", icon: <Sparkles size={17} />, endContent: mode === "act" ? <Check size={16} /> : undefined, onClick: () => void act(() => chats.setMode("act")) },
            { label: "Plan first", description: "Shows you the plan and waits for your yes", icon: <ListChecks size={17} />, endContent: mode === "plan" ? <Check size={16} /> : undefined, onClick: () => void act(() => chats.setMode("plan")) }
          ]}
        />
      </div>
    </div>
  );
}

/** Which language model answers, and the way to change it. */
function Model() {
  const kinds = useRpc(() => client.providerKinds(), [], ["world.changed", "changed:settings"]);
  const model = kinds.data?.active && kinds.data.kinds[kinds.data.active].model;
  if (!model) return null;
  return (
    <button type="button" className="under-pick" title={`${model}. Click to change`} onClick={() => go("settings")}>
      {/^kilo-auto\/free$/.test(model) ? "Free model" : modelName(model)}
    </button>
  );
}
