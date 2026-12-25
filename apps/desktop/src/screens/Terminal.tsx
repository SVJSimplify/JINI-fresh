import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Plus, X } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { Terminal as Screen } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { client, type PushEvent } from "../api";
import * as chats from "../chat";
import { Blank, ease, Offline, Waiting } from "../components/Page";
import { useAct, useCoreEvent, useOnline, useRpc } from "../hooks";
import { t, useLook } from "../look";
import { go } from "../nav";

interface Shell {
  id: string;
  name: string;
  shell: "powershell" | "cmd" | "bash";
  folder: string;
  by: "you" | "jini";
  over?: boolean;
  code?: number;
  title?: string;
  /** Shows what a coding agent does. Nobody types in it. */
  view?: { of: string; run: string; canGoOn?: boolean };
}
const NAMES = { powershell: "PowerShell", cmd: "Command Prompt", bash: "Bash" };
/** The one that was in front last, also after a look at another screen. */
let last = "";
/** Brings one to the front, from anywhere. */
export const showTerminal = async (id: string): Promise<void> => {
  // Closed, or from before Jini was last started: what was done is still in the list of agents.
  const all = await client.call<Shell[]>("shells.list").catch(() => []);
  if (!all.some((s) => s.id === id)) return go("agents");
  last = id;
  window.dispatchEvent(new CustomEvent("terminal", { detail: id }));
  go("terminal");
};

/** One terminal for both: the person types in it, Jini reads along and can type too. */
export function Terminal() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<Shell[]>("shells.list"), [], ["shells.changed"]);
  const [at, setAt] = useState(last);
  const [making, setMaking] = useState(false);
  const all = r.data ?? [];
  const one = all.find((s) => s.id === at) ?? all.at(-1);
  const pick = (id: string) => ((last = id), setAt(id), setMaking(false));
  useCoreEvent((e) => e.type === "shell.opened" && pick(String(e.id)));
  useEffect(() => {
    const to = (e: Event) => pick(String((e as CustomEvent).detail));
    window.addEventListener("terminal", to);
    return () => window.removeEventListener("terminal", to);
  }, []);
  const windows = navigator.userAgent.includes("Windows");
  const open = (p: { folder?: string; shell?: Shell["shell"] } = {}) =>
    act(async () => {
      const s = await client.call<Shell>("shells.open", p);
      r.reload();
      pick(s.id);
    });
  if (!online) return <div className="page"><Offline /></div>;
  if (!r.data) return <div className="page">{r.err ? <Blank tone="bad" title="The terminals didn't load" hint={r.err} action={<Button label="Try again" size="sm" onClick={r.reload} />} /> : <Waiting />}</div>;
  return (
    <div className="term">
      <header className="term-head">
        <div className="term-tabs" role="tablist" aria-label="Terminals">
          {all.map((s) => (
            <div key={s.id} className={`term-tab${s.id === one?.id && !making ? " on" : ""}${s.over && !s.view ? " over" : ""}`}>
              <button role="tab" aria-selected={s.id === one?.id} onClick={() => pick(s.id)} title={s.view ? `What ${s.view.of} does in ${s.folder}` : `${NAMES[s.shell]} in ${s.folder}`}>
                {s.id === one?.id && !making && <motion.span layoutId="term-on" className="term-on" transition={{ duration: t(0.36), ease }} />}
                <span>{s.name}</span>
                {s.view ? !s.over && <i className="term-live" title="Working right now" /> : s.by === "jini" && <small>Jini</small>}
              </button>
              <button className="mini" onClick={() => void act(() => client.call("shells.close", { id: s.id })).then(r.reload)} aria-label={`Close ${s.name}`} title={s.view ? "Close this view. The work goes on" : "Close it, and what runs in it"}><X size={14} /></button>
            </div>
          ))}
          <button className="mini term-new" onClick={() => setMaking(!making)} aria-expanded={making} aria-label="New terminal" title="New terminal"><Plus size={17} /></button>
        </div>
        {one && !making && (
          <Button label="Ask Jini about this" size="sm" onClick={() => (chats.write(`Look at the terminal "${one.name}" and `), go("home"))} />
        )}
      </header>
      <AnimatePresence mode="wait" initial={false}>
        {making || !one ? (
          <motion.div key="new" className="term-none" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.36), ease }}>
            <Make windows={windows} onOpen={open} />
          </motion.div>
        ) : (
          <motion.div key={one.id} className="term-box" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: t(0.2), ease }}>
            <View s={one} />
            {one.view && (
              <p className="term-over" role="status">
                {one.over ? `${one.view.of} is done here. ` : `This is ${one.view.of} at work, live. `}
                {!one.over && <button onClick={() => void act(() => client.call("coders.stop", { runId: one.view!.run }))}>Stop it</button>}
                {one.over && one.view.canGoOn && (
                  <button
                    onClick={() =>
                      void act(async () => {
                        const s = await client.call<Shell>("shells.goOn", { id: one.id }, 30000);
                        r.reload();
                        pick(s.id);
                      })
                    }
                  >
                    Go on in {one.view.of} yourself
                  </button>
                )}
              </p>
            )}
            {one.over && !one.view && <p className="term-over">It has ended{one.code ? ` with code ${one.code}` : ""}. <button onClick={() => void act(() => client.call("shells.close", { id: one.id })).then(() => open({ folder: one.folder, shell: one.shell }))}>Start it again</button></p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Make({ windows, onOpen }: { windows: boolean; onOpen: (p: { folder?: string; shell?: Shell["shell"] }) => Promise<boolean> }) {
  const [folder, setFolder] = useState("");
  const [kind, setKind] = useState<Shell["shell"]>(windows ? "powershell" : "bash");
  const trusted = useRpc(() => client.call<string[]>("trust.list"), [], ["changed:settings"]).data ?? [];
  return (
    <form className="give" onSubmit={(e) => (e.preventDefault(), void onOpen({ folder: folder.trim() || undefined, shell: kind }))}>
      <h1>A terminal for both of you</h1>
      <p>You type in it as always. Jini sees what is on it, so you can ask about an error, or let it type. It asks before a command that changes something.</p>
      {windows && (
        <div className="chips" role="radiogroup" aria-label="Kind">
          {(Object.keys(NAMES) as Shell["shell"][]).map((k) => (
            <button type="button" key={k} role="radio" aria-checked={k === kind} onClick={() => setKind(k)}>{NAMES[k]}</button>
          ))}
        </div>
      )}
      <TextInput label="Start in this folder" isOptional value={folder} onChange={setFolder} placeholder={windows ? "D:\\projects\\shop" : "~/projects/shop"} width="100%" autoComplete="off" />
      {trusted.length > 0 && (
        <div className="chips" role="group" aria-label="Folders Jini may work in">
          {trusted.slice(0, 6).map((f) => (
            <button type="button" key={f} title={f} aria-checked={f === folder} role="radio" onClick={() => setFolder(f)}>{f.split(/[\\/]/).filter(Boolean).at(-1)}</button>
          ))}
        </div>
      )}
      <div className="dialog-acts">
        <Button label="Open" type="submit" variant="primary" />
      </div>
    </form>
  );
}

/** Above the message box, while a coding agent works: one press from watching it. */
export function AtWork() {
  const all = useRpc(() => client.call<Shell[]>("shells.list"), [], ["shells.changed"]).data ?? [];
  const now = all.filter((s) => s.view && !s.over);
  return (
    <AnimatePresence initial={false}>
      {now.map((s) => (
        <motion.p key={s.id} className="at-work" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: t(0.36), ease }}>
          <i className="term-live" />
          <span>{s.view!.of} is working in {s.folder.split(/[\\/]/).filter(Boolean).at(-1)}</span>
          <button onClick={() => void showTerminal(s.id)}>Watch it</button>
        </motion.p>
      ))}
    </AnimatePresence>
  );
}

/** Colours from the person's own look. Red, amber and the like stay what they are. */
function colours() {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  const light = document.documentElement.style.colorScheme === "light";
  return {
    background: "#00000000",
    foreground: v("--ink"),
    cursor: v("--flame"),
    cursorAccent: v("--ground"),
    selectionBackground: `${v("--flame")}40`,
    ...(light
      ? { black: "#1c1c1a", red: "#b03a20", green: "#17764a", yellow: "#865700", blue: "#2458b8", magenta: "#8b3fa8", cyan: "#0c6f7d", white: "#6b6a64", brightBlack: "#77766f", brightRed: "#c8452a", brightGreen: "#1f8f5a", brightYellow: "#9a6700", brightBlue: "#2f6bd8", brightMagenta: "#a04fc0", brightCyan: "#12879a", brightWhite: "#1c1c1a" }
      : { black: "#3a3a38", red: "#ff8a73", green: "#7ddcab", yellow: "#f0cb7a", blue: "#83b4ff", magenta: "#d9a0f5", cyan: "#7bd7e0", white: "#dcdbd5", brightBlack: "#8f8e87", brightRed: "#ffa695", brightGreen: "#a0ecc4", brightYellow: "#f9dd9f", brightBlue: "#aaccff", brightMagenta: "#e8c0fb", brightCyan: "#a5e8ee", brightWhite: "#ffffff" })
  };
}

function View({ s }: { s: Shell }) {
  const box = useRef<HTMLDivElement>(null);
  const screen = useRef<Screen>(undefined);
  const look = useLook();
  useEffect(() => {
    let live = true;
    let off = () => undefined as void;
    void (async () => {
      const [{ Terminal: X }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      // Measured with the wrong letters, every line would be too long.
      await document.fonts.load('13.5px "JetBrains Mono"').catch(() => undefined);
      if (!live || !box.current) return;
      const x = new X({ fontFamily: '"JetBrains Mono", Consolas, monospace', fontSize: 13.5, lineHeight: 1.25, cursorBlink: !s.view, disableStdin: !!s.view, ...(s.view ? { cursorInactiveStyle: "none" as const } : {}), cursorStyle: "bar", cursorWidth: 2, scrollback: 6000, allowTransparency: true, allowProposedApi: true, theme: colours() });
      const fit = new FitAddon();
      x.loadAddon(fit);
      x.open(box.current);
      screen.current = x;
      // What comes while the past is on its way is already part of it.
      let ready = false;
      let early: string[] = [];
      const news = client.onEvent((e: PushEvent) => {
        if (e.type !== "shell.data" || e.id !== s.id) return;
        if (ready) x.write(String(e.data));
        else early.push(String(e.data));
      });
      const size = () => {
        if (!box.current?.clientWidth) return;
        fit.fit();
        void client.call("shells.size", { id: s.id, cols: x.cols, rows: x.rows }).catch(() => undefined);
      };
      size();
      const past = await client.call<string>("shells.past", { id: s.id }).catch(() => "");
      if (live) {
        x.write(past);
        // Pieces that were not yet in the past when it was read.
        const rest = early.join("");
        let k = Math.min(rest.length, past.length);
        while (k > 0 && !past.endsWith(rest.slice(0, k))) k--;
        if (rest.length > k) x.write(rest.slice(k));
      }
      early = [];
      ready = true;
      const keys = x.onData((data) => void client.call("shells.write", { id: s.id, data }).catch(() => undefined));
      x.attachCustomKeyEventHandler((e) => {
        if (e.type !== "keydown" || !e.ctrlKey || e.altKey) return true;
        const k = e.key.toLowerCase();
        // Ctrl C copies when something is marked, and stops the program when nothing is.
        if (k === "c" && (e.shiftKey || x.hasSelection())) {
          void navigator.clipboard.writeText(x.getSelection()).catch(() => undefined);
          x.clearSelection();
          e.preventDefault();
          return false;
        }
        // The window's own paste event does the rest.
        if (k === "v") return false;
        // Search, sidebar and "stop everything" stay with Jini.
        return !(k === "k" || k === "b" || k === ".");
      });
      let soon = 0;
      const ro = new ResizeObserver(() => (window.clearTimeout(soon), (soon = window.setTimeout(size, 90))));
      ro.observe(box.current);
      x.focus();
      off = () => {
        window.clearTimeout(soon);
        ro.disconnect();
        keys.dispose();
        news();
        x.dispose();
      };
      if (!live) off();
    })();
    return () => {
      live = false;
      off();
      screen.current = undefined;
    };
  }, [s.id]);
  useEffect(() => {
    const x = screen.current;
    if (x) x.options.theme = colours();
  }, [look]);
  return <div ref={box} className="term-screen" role="group" aria-label={`Terminal ${s.name}`} />;
}
