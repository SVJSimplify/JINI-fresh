import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Markdown } from "@astryxdesign/core/Markdown";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { ArrowDown, ArrowUp, Check, ChevronRight, CornerDownRight, Minus, Square, X } from "lucide-react";
import { client, type PermissionRequest } from "../api";
import * as chats from "../chat";
import type { Chat, Line, Live, Mode, Todo } from "../chat";
import { Approval } from "../components/Approval";
import { Beside, useBeside } from "../components/Beside";
import { Brain, modelName } from "../components/Brain";
import { Echo, SPOUT, type EchoMood } from "../components/Echo";
import { ease } from "../components/Page";
import { JobCard } from "../components/Jobs";
import { Smoke } from "../components/Smoke";
import { Steps } from "../components/Steps";
import { isTauri, plain, useAct, useCoreEvent, useOnline, useRpc, useStatus } from "../hooks";
import { isOpen, useJobs } from "../jobs";
import { go } from "../nav";

interface SlashCommand {
  name: string;
  description: string;
  source: string;
}

// Things Jini's own tools can do today.
const STARTERS = ["Open YouTube and search for lo-fi beats", "Compare three good phones under 20,000 rupees", "Remind me every Friday at 5 to send the report"];

export function Home({ queue, drop }: { queue: PermissionRequest[]; drop: (id: string) => void }) {
  const online = useOnline();
  const { chat, current, mode, hasModel, sessions } = chats.useChats();
  const live = chat.live;
  const empty = chat.lines.length === 0 && !live;
  const mood: EchoMood = !online ? "offline" : live ? "thinking" : "idle";
  const beside = useBeside();
  const side = online && hasModel !== false && beside.any;
  // One puff of smoke each time a reply lands.
  const [puff, setPuff] = useState(0);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !live) setPuff((n) => n + 1);
    was.current = !!live;
  }, [!!live]);

  const title = sessions.find((s) => s.id === current)?.title;
  return (
    <div className={`home${empty ? " home-empty" : ""}${side ? " home-side" : ""}`}>
      <header className="chat-bar">{!empty && <h1 title={title}>{title}</h1>}</header>
      <AnimatePresence mode="popLayout" initial={false}>
        {empty ? (
          <motion.div key="hero" className="hero" exit={{ opacity: 0, y: -16 }} transition={{ duration: 0.26, ease }}>
            <Hero mood={mood} hasModel={hasModel} puff={puff} />
          </motion.div>
        ) : (
          <motion.div key={current} className="thread" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18, ease }}>
            <Thread chat={chat} />
          </motion.div>
        )}
      </AnimatePresence>
      {side && <Beside {...beside} />}
      <Dock key={current} current={current} chat={chat} mode={mode} empty={empty} queue={queue} drop={drop} />
    </div>
  );
}

function Hero({ mood, hasModel, puff }: { mood: EchoMood; hasModel: boolean | null; puff: number }) {
  const echo = useRef<HTMLSpanElement>(null);
  const status = useStatus();
  const online = status === "connected";
  const wrong = status === "unauthorized";
  const fresh = online && hasModel === false;
  const me = useRpc(() => client.call<{ callMe: string }>("profile.get"), [hasModel], ["world.changed"]).data?.callMe;
  return (
    <>
      <Smoke from={echo} spot={SPOUT} mood={mood} puff={puff} lean={-0.95} />
      <div className="hero-echo">
        <Echo ref={echo} size={250} mood={mood} rise label="Echo, Jini's genie, rising from a lamp" />
      </div>
      <div className="hero-text">
        <h1>{wrong ? "The core turned down this token" : !online ? "The lamp's gone cold" : fresh ? "Hi, I'm Jini" : me ? `What should I do, ${me}?` : "What should I do on this PC?"}</h1>
        <p>
          {wrong
            ? "Paste the token the core printed when it started"
            : !online
              ? "Jini's core isn't running. I'll be back the moment it is"
              : fresh
                ? "I open apps, work on websites and look after bigger jobs in the background. One choice and we can start"
                : "I open apps, work in your browser and on screen, and remember what you tell me"}
        </p>
        {wrong && (
          <div>
            <Button label="Connection settings" variant="primary" onClick={() => go("advanced")} />
          </div>
        )}
        {fresh && <Brain first />}
        {online && hasModel !== false && (
          <ul className="starters">
            {STARTERS.map((s) => (
              <li key={s}>
                <button onClick={() => void chats.send(s)}>
                  <CornerDownRight size={15} strokeWidth={1.6} aria-hidden />
                  {s}
                </button>
              </li>
            ))}
          </ul>
        )}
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
          {chat.lines.map((l) => (
            <Fragment key={l.id}>
              <Message l={l} />
              {l.id === chat.foldedUpTo && <p className="folded">Jini keeps a summary of everything above, so there is room to go on. Nothing is deleted</p>}
            </Fragment>
          ))}
          {chat.live && <Writing live={chat.live} />}
        </div>
      </div>
      <AnimatePresence>
        {away && (
          <motion.div className="to-end" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={{ duration: 0.18, ease }}>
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

function Words({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <Markdown className="md" isStreaming={streaming} contentWidth="100%" headingLevelStart={3} autolink="gfm" onLinkClick={openLink}>
      {text}
    </Markdown>
  );
}

function Message({ l }: { l: Line }) {
  return (
    <motion.article className={`msg msg-${l.role}`} initial={{ opacity: 0, y: l.role === "you" ? 22 : 8, scale: l.role === "you" ? 0.97 : 1 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.3, ease }}>
      {l.items.length > 0 && <Steps items={l.items} />}
      {l.role === "jini" ? <Words text={l.text} /> : <p>{l.text}</p>}
    </motion.article>
  );
}

function Writing({ live }: { live: Live }) {
  return (
    <article className="msg msg-jini">
      <Steps items={live.items} live since={live.startedAt} />
      {live.text && <Words text={live.text} streaming />}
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
    <motion.section className="plan" aria-label="Jini's plan" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease }}>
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
      <Approval queue={queue} drop={drop} docked />
      {says && <p className="dock-says" role="status">{says}</p>}
      <Composer chat={chat} id={current} mode={mode} />
    </div>
  );
}

function Composer({ chat, id, mode }: { chat: Chat; id: string; mode: Mode }) {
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

  const send = () => {
    if (!text.trim() || !online) return;
    void chats.send(text);
    setText("");
    typing(false);
  };
  const take = (c: SlashCommand) => {
    setText(`/${c.name} `);
    input.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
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
      <AnimatePresence>
        {chat.queued && (
          <motion.div className="queued" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.2, ease }}>
            <span>Next</span>
            <p>{chat.queued}</p>
            <IconButton label="Don't send it" icon={<X size={14} />} size="sm" variant="ghost" onClick={() => chats.unqueue()} />
          </motion.div>
        )}
      </AnimatePresence>
      <form
        className="composer"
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
        <textarea
          ref={input}
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setShut(false);
            typing(!!e.target.value.trim());
          }}
          onKeyDown={onKey}
          placeholder={!online ? "Waiting for the core" : live ? "Add the next thing" : commands.length ? "Message Jini, or / for commands" : "Message Jini"}
          aria-label="Message"
          aria-controls={menu.length ? "slash-menu" : undefined}
          aria-activedescendant={menu.length ? `slash-${pick}` : undefined}
          disabled={!online}
          autoFocus={chats.hasModel() !== false}
        />
        <div className="composer-bar">
          <SegmentedControl label="Mode" size="sm" value={mode} onChange={(m) => void act(() => chats.setMode(m as Mode))} isDisabled={!online || live}>
            <SegmentedControlItem value="act" label="Act" />
            <SegmentedControlItem value="plan" label="Plan" />
          </SegmentedControl>
          <Model />
          <span className="grow" />
          {live && <IconButton label="Stop" tooltip="Stop (Esc)" icon={<Square size={12} fill="currentColor" />} onClick={() => void act(() => chats.stop())} />}
          {(!live || text.trim()) && <IconButton label={live ? "Send after this" : "Send"} icon={<ArrowUp size={17} strokeWidth={2.2} />} variant={text.trim() ? "primary" : "secondary"} type="submit" isDisabled={!online || !text.trim()} />}
        </div>
      </form>
    </div>
  );
}

/** Which language model answers, and the way to change it. */
function Model() {
  const kinds = useRpc(() => client.providerKinds(), [], ["world.changed", "changed:settings"]);
  const model = kinds.data?.active && kinds.data.kinds[kinds.data.active].model;
  if (!model) return null;
  return (
    <button type="button" className="composer-model" title={`${model}. Click to change`} onClick={() => go("settings")}>
      {/^free$/i.test(modelName(model)) ? "Free model" : modelName(model)}
    </button>
  );
}
