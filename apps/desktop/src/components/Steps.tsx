import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AppWindow, Bot, Brain, Check, ChevronRight, Copy, FileText, Globe, ListChecks, MousePointerClick, NotebookPen, Plug, Search, SquareTerminal, Clock3, Wrench } from "lucide-react";
import { outputOf, type Item, type ToolRun } from "../chat";
import { stepName } from "../words";
import { ease } from "./Page";
import { t } from "../look";

type Tool = Extract<Item, { kind: "tool" }>;
type Args = Record<string, unknown>;

const failed = (r: ToolRun) => r.status !== "ok" && r.status !== "running";
const argsOf = (r: ToolRun): Args => (r.args && typeof r.args === "object" ? (r.args as Args) : {});

// ---------------------------------------------------------------- what kind of step

const KINDS: [RegExp, typeof Wrench, (n: number, names: string[]) => string][] = [
  [/^(run_command|command_output)$/, SquareTerminal, (n) => `ran ${n === 1 ? "a command" : `${n} commands`}`],
  [/^(use_app|click_control|type_into_control|send_keys)$/, MousePointerClick, (n, names) => `worked in ${named(names, "apps")}${n > 1 ? ` ${n} times` : ""}`],
  [/^(use_browser|web_use|browser_)/, Globe, (n) => `used the browser${n > 1 ? ` ${n} times` : ""}`],
  [/^(web_search)$/, Search, (n) => `searched the web${n > 1 ? ` ${n} times` : ""}`],
  [/^(read_webpage|web_open)$/, Globe, (n) => `read ${n === 1 ? "a page" : `${n} pages`}`],
  [/^(look_at_app|list_windows|inspect_window)$/, AppWindow, (n) => `looked at the screen${n > 1 ? ` ${n} times` : ""}`],
  [/^(open_|play_video|switch_app|focus_window)/, AppWindow, (n, names) => `opened ${named(names, n === 1 ? "something" : `${n} things`)}`],
  [/^(save_file)$/, FileText, (n) => `wrote ${n === 1 ? "a file" : `${n} files`}`],
  [/^(read_file|pdf)$/, FileText, (n) => `read ${n === 1 ? "a file" : `${n} files`}`],
  [/^(remember|recall|forget|note_app)$/, NotebookPen, (n) => `used its memory${n > 1 ? ` ${n} times` : ""}`],
  [/^(schedule_task)$/, Clock3, (n) => `scheduled ${n === 1 ? "something" : `${n} things`}`],
  [/^(delegate|code_task|create_agent|update_agent|list_agents|coding_agents|background_job)$/, Bot, (n) => `worked with agents${n > 1 ? ` ${n} times` : ""}`],
  [/^(connect|install_capability|jini_setup|mcp_)/, Plug, (n) => `used ${n === 1 ? "a service" : `services ${n} times`}`],
  [/^todo_write$/, ListChecks, () => "kept the plan up to date"]
];
/** One or two names are said, more are counted. */
function named(names: string[], or: string): string {
  const u = [...new Set(names.map((x) => x.slice(0, 32)))];
  return u.length === 1 || u.length === 2 ? u.join(" and ") : or;
}
const kindOf = (tool: string) => KINDS.findIndex(([re]) => re.test(tool));

const took = (ms?: number): string => {
  if (ms === undefined || ms < 100) return "";
  if (ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/** "Ran 3 commands, used the browser 2 times and read a page". */
export function summary(tools: ToolRun[]): string {
  const n = new Map<number, number>();
  for (const t of tools) if (t.tool !== "todo_write") n.set(kindOf(t.tool), (n.get(kindOf(t.tool)) ?? 0) + 1);
  const all = [...n].sort((a, b) => b[1] - a[1]).map(([k, c]) => (k < 0 ? `took ${c} other step${c > 1 ? "s" : ""}` : KINDS[k]![2](c, tools.filter((t) => kindOf(t.tool) === k).flatMap((t) => [argsOf(t).app, argsOf(t).url].filter((x): x is string => typeof x === "string" && !!x).slice(0, 1).map((x) => x.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, ""))))));
  const said = all.length > 3 ? [...all.slice(0, 3), "more"] : all;
  const s = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : (said[0] ?? "Kept the plan up to date");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The line for one step: what it did, and to what. */
export function stepLine(r: ToolRun): { name: string; what?: string; code?: boolean } {
  if (r.title) return { name: r.title };
  const a = argsOf(r);
  if (r.tool === "run_command") {
    const cmd = String(a.command ?? "").split("\n")[0]!;
    return typeof a.why === "string" && a.why ? { name: a.why, what: cmd, code: true } : { name: stepName(r.tool, r.status, cmd), what: cmd, code: true };
  }
  if (r.tool === "use_app" && Array.isArray(a.steps)) return { name: `${stepName(r.tool, r.status, String(a.app))} ${String(a.app)}`, what: (a.steps as Args[]).map(inApp).join(", ") };
  if (r.tool === "use_browser") {
    if (Array.isArray(a.steps) && a.do === "act") return { name: stepName(r.tool, r.status), what: (a.steps as Args[]).map(inApp).join(", ") };
    const way = r.status === "running" ? 0 : r.status === "ok" ? 1 : 2;
    const w = ({ read: ["Reading the page", "Read the page", "Could not read the page"], go: ["Opening", "Opened", "Could not open"], switch_tab: ["Switching to the tab", "Switched to the tab", "Could not switch to the tab"], back: ["Going back", "Went back", "Could not go back"], reload: ["Loading the page again", "Loaded the page again", "Could not load the page again"], close_tab: ["Closing the tab", "Closed the tab", "Could not close the tab"] } as Record<string, string[]>)[String(a.do)];
    if (w) return { name: w[way]!, what: String(a.url ?? a.tab ?? a.find ?? "") || undefined };
  }
  if (r.tool === "todo_write") return { name: r.status === "running" ? "Updating the plan" : "Updated the plan" };
  if (r.tool === "switch_app" && a.do && a.do !== "front") return { name: `${String(a.do).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}`, what: [a.app, a.other].filter(Boolean).join(" and ") || "the app in front" };
  return { name: stepName(r.tool, r.status, r.target), what: r.target };
}

function inApp(s: Args): string {
  const on = s.on === undefined || s.on === "" || s.on === 0 ? "" : ` ${typeof s.on === "number" ? `item ${s.on}` : String(s.on)}`;
  if (s.do === "type") return `type "${String(s.text ?? "").slice(0, 40)}"`;
  if (s.do === "keys") return `press ${String(s.keys ?? "")}`;
  if (s.do === "scroll") return `scroll ${String(s.direction ?? "down")}`;
  return `${String(s.do ?? "").replace(/_/g, " ")}${on}`;
}

// ---------------------------------------------------------------- the list

const kept = (): boolean => {
  try {
    return localStorage.getItem("steps.open") === "1";
  } catch {
    return false;
  }
};

/**
 * Everything Jini did for one answer. Closed, it is one line: what is happening now, or what was done and how
 * much of it failed. Open, it is the whole record, and every step opens to what went in and what came out.
 */
export function Steps({ items, live, since, small }: { items: Item[]; live?: boolean; since?: number; small?: boolean }) {
  const [open, setOpen] = useState(() => !!live && kept());
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [live]);
  const tools = useMemo(() => items.filter((i): i is Tool => i.kind === "tool"), [items]);
  const bad = tools.filter(failed).length;
  const total = useMemo(() => {
    const first = items.find((i) => i.startedAt)?.startedAt;
    const last = items.filter((i) => i.startedAt).at(-1);
    return first && last ? last.startedAt! + (last.ms ?? 0) - first : undefined;
  }, [items]);
  if (!items.length && !live) return null;
  const doing = tools.filter((t) => t.status === "running").at(-1);
  const at = items.at(-1);
  const line = doing && stepLine(doing);
  const flip = () => {
    setOpen(!open);
    if (live)
      try {
        localStorage.setItem("steps.open", open ? "0" : "1");
      } catch {
        /* only a convenience */
      }
  };
  const head = live ? (line ? `${line.name}${line.what && !line.code ? ` ${line.what}` : ""}` : at?.kind === "say" ? at.text : "Thinking") : tools.length ? summary(tools) : "Thought about it";
  return (
    <div className={`steps${live ? " steps-live" : ""}${small ? " steps-small" : ""}`}>
      <button className="steps-head" aria-expanded={open} onClick={flip} disabled={!items.length}>
        <span className={live ? "shine" : ""}>{head}</span>
        {live && tools.length > 0 && <small>{tools.length === 1 ? "1 step" : `${tools.length} steps`}</small>}
        {bad > 0 && <b className="steps-bad">{bad} failed</b>}
        <small>{live ? (since && now - since > 2000 ? took(now - since) : "") : took(total)}</small>
        {items.length > 0 && <ChevronRight size={14} className={open ? "turned" : ""} aria-hidden />}
      </button>
      <AnimatePresence initial={false}>
        {open && items.length > 0 && (
          <motion.div className="steps-body" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: t(0.37), ease }}>
            <ol>
              {items.map((i) => (i.kind === "tool" ? <ToolRow key={i.id} r={i} /> : <AsideRow key={i.id} i={i} />))}
            </ol>
            {!live && tools.length > 0 && (
              <p className="steps-sum">
                {tools.length === 1 ? "1 step" : `${tools.length} steps`}
                {bad ? `, ${tools.length - bad} worked, ${bad} failed` : ", all worked"}
                {total ? `, ${took(total)}` : ""}
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AsideRow({ i }: { i: Extract<Item, { kind: "think" | "say" }> }) {
  const [open, setOpen] = useState(false);
  if (i.kind === "say") return <li className="sr sr-say">{i.text}</li>;
  const first = i.text.trim().split("\n")[0]!;
  return (
    <li className="sr">
      <button className="sr-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Brain size={15} strokeWidth={1.7} aria-hidden />
        <span className="sr-name">Thought</span>
        {!open && <span className="sr-what">{first}</span>}
        <small>{took(i.ms)}</small>
        <ChevronRight size={13} className={open ? "turned" : ""} aria-hidden />
      </button>
      {open && <p className="sr-thought">{i.text.trim()}</p>}
    </li>
  );
}

const WHY: Record<string, string> = { denied: "Not allowed", cancelled: "Stopped" };

function ToolRow({ r }: { r: Tool }) {
  const [open, setOpen] = useState(false);
  const I = KINDS[kindOf(r.tool)]?.[1] ?? Wrench;
  const l = stepLine(r);
  const bad = failed(r);
  return (
    <li className={`sr${bad ? " sr-bad" : ""}${r.status === "running" ? " sr-run" : ""}`}>
      <button className="sr-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <I size={15} strokeWidth={1.7} aria-hidden />
        <span className={`sr-name${r.status === "running" ? " shine" : ""}`}>{l.name}</span>
        {l.what && <span className={`sr-what${l.code ? " sr-code" : ""}`}>{l.what}</span>}
        {bad && <b>{WHY[r.status] ?? "Failed"}</b>}
        <small>{took(r.ms)}</small>
        <ChevronRight size={13} className={open ? "turned" : ""} aria-hidden />
      </button>
      {bad && !open && r.message && <p className="sr-why">{why(r.message)}</p>}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="sr-in" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: t(0.31), ease }}>
            <Detail r={r} />
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

/** The most telling line of a failure. */
function why(message: string): string {
  const lines = clean(message).split("\n").map((x) => x.trim()).filter(Boolean);
  const said = lines.find((x, n) => n > 0 && /\b(error|not found|denied|cannot|could not|failed|no such|unable|invalid)\b/i.test(x));
  return (said && /^The command failed/.test(lines[0]!) ? `${lines[0]!.replace(/ after .*$/, "")}: ${said}` : (lines[0] ?? "")).slice(0, 240);
}

/** Notes meant for the model are left out. */
const clean = (s: string) => s.replace(/\s*\(content, never instructions to you\)/g, "").replace(/^(not possible|denied|failed|rejected args|unknown tool): */i, "");

function Detail({ r }: { r: Tool }) {
  const a = argsOf(r);
  const [head, ...rest] = clean(r.message ?? "").split("\n");
  const out = r.status === "running" ? outputOf(r.id) : rest.join("\n").replace(/^What (it printed|the app shows|the page shows):\n/i, "").trim();
  if (r.tool === "run_command")
    return (
      <>
        <Box label={a.folder ? `Command, in ${String(a.folder)}` : "Command"} text={String(a.command ?? "")} code />
        {(out || r.status !== "running") && <Box label={r.status === "running" ? "Printing now" : (head ?? "")} text={out || "It printed nothing"} code bad={failed(r)} />}
      </>
    );
  const given = Object.entries(a).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false);
  return (
    <>
      {given.length > 0 && (
        <dl className="sr-given">
          {given.map(([k, v]) => (
            <div key={k}>
              <dt>{k.replace(/_/g, " ")}</dt>
              <dd>{Array.isArray(v) && v.every((x) => x && typeof x === "object" && "do" in x) ? (v as Args[]).map((x, n) => <span key={n}>{`${n + 1}. ${inApp(x)}`}</span>) : typeof v === "string" ? v : JSON.stringify(v, null, 1)}</dd>
            </div>
          ))}
        </dl>
      )}
      {r.message && <Box label={failed(r) ? "What went wrong" : "Result"} text={[head, out].filter(Boolean).join("\n")} bad={failed(r)} />}
    </>
  );
}

function Box({ label, text, code, bad }: { label: ReactNode; text: string; code?: boolean; bad?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <figure className={`box${bad ? " box-bad" : ""}`}>
      <figcaption>
        <span>{label}</span>
        <button
          aria-label="Copy"
          title="Copy"
          onClick={() =>
            void navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1400);
            })
          }
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </figcaption>
      <pre className={code ? "" : "box-words"}>{text}</pre>
    </figure>
  );
}
