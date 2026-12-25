import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronRight, FolderOpen, Plus, Square } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client } from "../api";
import { targetOf, type Item } from "../chat";
import { Face } from "../components/Face";
import { Focus } from "../components/Focus";
import { Blank, count, Dot, ease, Offline, Page, Rows, RowText, Sure, Waiting, when, type Tone } from "../components/Page";
import { Steps } from "../components/Steps";
import { showTerminal } from "./Terminal";
import { useAct, useCoreEvent, useOnline, useRpc } from "../hooks";
import { t } from "../look";
import { folderName, useBoard, type Board, type Outside, type Run } from "../runs";
import { stepName } from "../words";
import { Do } from "./Reach";

interface Agent {
  id: string;
  name: string;
  role: string;
  instructions: string;
  status: "idle" | "busy" | "disabled";
  stats: { done: number; failed: number };
}
interface Coder {
  id: string;
  name: string;
  installed: boolean;
  signedIn?: boolean;
  signInHelp: string;
  site: string;
  own?: boolean;
  running: number;
  last?: { task: string; status: string; result: string; at: number };
}
/** What is in front: one member of the team, a new one, the list of others, or one piece of work. */
type Open = { who: string } | { run: string } | "new" | "more" | null;

const ENDED: Record<Run["status"], [Tone, string]> = { running: ["live", "Working on it"], done: ["ok", "Done"], failed: ["bad", "Didn't work"], stopped: ["warn", "Stopped"] };

export function Agents() {
  const online = useOnline();
  const own = useRpc(() => client.employees() as unknown as Promise<Agent[]>, [], ["changed:agents"]);
  const coders = useRpc(() => client.call<Coder[]>("coders.list"), [], ["world.changed", "changed:settings", "changed:agents"]);
  const board = useBoard();
  const [open, setOpen] = useState<Open>(null);
  useCoreEvent((e) => {
    if (e.type === "employee.created" || e.type === "employee.removed") own.reload();
    // Only a beginning or an end changes the team, not each step.
    if (e.type === "run.updated" && ((e.run as Run).status !== "running" || !(e.run as Run).steps.length)) (own.reload(), coders.reload());
  });
  const all = coders.data ?? [];
  const here = all.filter((c) => c.installed);
  const others = all.filter((c) => !c.installed);
  const close = () => setOpen(null);
  const who = open && typeof open === "object" && "who" in open ? open.who : "";
  const runId = open && typeof open === "object" && "run" in open ? open.run : "";
  const run = board && (board.working.find((r) => r.id === runId) ?? board.recent.find((r) => r.id === runId));
  const agent = own.data?.find((a) => a.id === who);
  const coder = here.find((c) => `code:${c.id}` === who);
  const folders = useMemo(() => [...new Set([...(board?.working ?? []), ...(board?.recent ?? [])].flatMap((r) => r.folder ?? []).concat((board?.outside ?? []).map((o) => o.folder)))].slice(0, 5), [board]);

  return (
    <Page title="Agents" about="Who works for you, and what each is doing right now" wide actions={online && own.data && <Button label="New agent" icon={<Plus size={16} />} size="sm" onClick={() => setOpen("new")} />}>
      {!online ? (
        <Offline />
      ) : !own.data || !coders.data || !board ? (
        own.err || coders.err ? <Blank tone="bad" title="That didn't load" hint={own.err ?? coders.err ?? ""} action={<Button label="Try again" size="sm" onClick={() => (own.reload(), coders.reload())} />} /> : <Waiting />
      ) : (
        <>
          <Now board={board} onOpen={(id) => setOpen({ run: id })} />
          <section aria-label="Your team">
            <ul className="team">
              {own.data.map((a) => (
                <Member key={a.id} name={a.name} line={a.role} state={a.status === "busy" ? "Working now" : a.status === "disabled" ? "Switched off" : a.stats.done ? `${count(a.stats.done, "job")} done` : "Not used yet"} busy={a.status === "busy"} off={a.status === "disabled"} onOpen={() => setOpen({ who: a.id })} />
              ))}
              {here.map((c) => (
                <Member key={c.id} name={c.name} line={c.last?.task ?? "Works on code and files in a folder"} state={c.running ? "Working now" : c.signedIn === false ? "Needs you to sign in" : c.last ? `Last ${when(c.last.at)}` : "Ready"} busy={c.running > 0} warn={c.signedIn === false} onOpen={() => setOpen({ who: `code:${c.id}` })} />
              ))}
              <li>
                <button className="member member-new" onClick={() => setOpen("new")}>
                  <Plus size={22} strokeWidth={1.6} aria-hidden />
                  <b>New agent</b>
                  <span>One sentence on what it does is enough</span>
                </button>
              </li>
            </ul>
          </section>
          <footer className="know-foot">
            <OutsideSwitch />
            <Button label={here.length ? "Connect another agent" : "Connect Claude Code, Codex and others"} size="sm" variant="ghost" onClick={() => setOpen("more")} />
          </footer>
        </>
      )}
      <Focus open={!!agent} title={agent?.name ?? ""} about={agent?.role} onClose={close}>
        {agent && <Give key={agent.id} who={agent.id} onGiven={close} off={agent.status === "disabled"} />}
        {agent && <Past who={agent.id} />}
        {agent && <Edit a={agent} onDone={own.reload} onGone={() => (close(), own.reload())} />}
      </Focus>
      <Focus open={!!coder} title={coder?.name ?? ""} about={coder?.signedIn === false ? coder.signInHelp : "Keeps its own account. Jini gives it the work and passes on what it asks"} onClose={close}>
        {coder?.signedIn === false ? <Do reload={coders.reload} x={{ id: `coder:${coder.id}`, kind: "coder", name: coder.name, about: "", state: "sign-in", link: coder.site || undefined, can: "sign-in" }} /> : coder && <Give key={coder.id} who={`code:${coder.id}`} folders={folders} needsFolder onGiven={close} />}
        {coder && <Past who={`code:${coder.id}`} />}
        {coder?.own && <Forget id={coder.id} name={coder.name} onDone={() => (close(), coders.reload())} />}
      </Focus>
      <Focus open={open === "new"} title="A new agent" about="It remembers its job and what it did before" onClose={close}>
        <New onDone={() => (close(), own.reload())} />
      </Focus>
      <Focus open={open === "more"} title="More agents" about="Jini works with any agent that speaks the Agent Client Protocol" onClose={close}>
        <More list={others} onDone={coders.reload} />
      </Focus>
      <Focus open={!!run} title={run?.name ?? ""} about={run?.folder} onClose={close}>
        {run && <Whole r={run} />}
        {run && run.status !== "running" && board?.open?.some((o) => `code:${o.id}` === run.who && o.folder === run.folder) && <GoOn key={run.id} r={run} onGiven={close} />}
      </Focus>
    </Page>
  );
}

// ------------------------------------------------------------ what is going on

function Now({ board, onOpen }: { board: Board; onOpen: (id: string) => void }) {
  const going = board.working.length + board.outside.length;
  return (
    <section aria-label="Working now" className="now">
      <AnimatePresence initial={false} mode="popLayout">
        {board.working.map((r) => (
          <Card key={r.id} name={r.name} task={r.task} folder={r.folder} line={nowLine(r)} plan={r.plan} since={r.startedAt} state="working" onOpen={() => onOpen(r.id)} stop={r.id} />
        ))}
        {board.outside.map((o) => (
          <Card key={o.id} name={o.name} task={o.task} folder={o.folder} line={o.status === "done" ? "Finished, waiting for your next message" : o.status === "waiting" ? `${o.now ? `${o.now}. ` : ""}No news for a while. It may need your OK` : (o.now ?? "Thinking")} state={o.status} at={o.at} />
        ))}
        {!going && (
          <motion.p key="none" className="now-none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: t(0.36), ease }}>
            Nobody is working right now. Pick one below to give it a job.
          </motion.p>
        )}
      </AnimatePresence>
    </section>
  );
}

const nowLine = (r: Run): string => {
  const s = r.steps.filter((x) => x.status === "running").at(-1);
  return s ? stepText(s) : r.steps.length ? "Thinking about the next step" : "Getting started";
};

function Card({ name, task, folder, line, plan, since, at, state, onOpen, stop }: { name: string; task: string; folder?: string; line: string; plan?: Run["plan"]; since?: number; at?: number; state: Outside["status"]; onOpen?: () => void; stop?: string }) {
  const act = useAct();
  const [stopping, setStopping] = useState(false);
  const done = plan?.filter((p) => p.done).length ?? 0;
  return (
    <motion.article layout className={`doing doing-${state}`} initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: t(0.5), ease }}>
      <Face name={name} size={52} busy={state === "working"} />
      <div>
        <header>
          <b>{name}</b>
          {folder && (
            <span title={folder}>
              <FolderOpen size={13} strokeWidth={1.8} aria-hidden />
              {folderName(folder)}
            </span>
          )}
          <small>{since ? <Elapsed since={since} /> : at ? `Started by you, ${when(at)}` : ""}</small>
        </header>
        <p className="doing-task" title={task}>{task}</p>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p key={line} className={`doing-line${state === "working" ? " shine" : ""}`} role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: t(0.36), ease }}>
            {stopping ? "Stopping" : line}
          </motion.p>
        </AnimatePresence>
        {plan && plan.length > 0 && (
          <div className="doing-plan" title={plan.map((p) => `${p.done ? "Done" : p.now ? "Now" : "To do"}: ${p.text}`).join("\n")}>
            <i className="hud-bar" aria-hidden>
              <b style={{ transform: `scaleX(${done / plan.length})` }} />
            </i>
            <small>
              {done} of {plan.length}
            </small>
          </div>
        )}
      </div>
      <footer>
        {stop && (
          <button className="mini" title="Stop" aria-label={`Stop ${name}`} disabled={stopping} onClick={() => (setStopping(true), void act(() => client.call("coders.stop", { runId: stop })).then((ok) => !ok && setStopping(false)))}>
            <Square size={13} fill="currentColor" />
          </button>
        )}
        {onOpen && (
          <button className="mini" title="See every step" aria-label={`See every step of ${name}`} onClick={onOpen}>
            <ChevronRight size={17} />
          </button>
        )}
      </footer>
    </motion.article>
  );
}

function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.round((Date.now() - since) / 1000));
  return <>{s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`}</>;
}

// -------------------------------------------------------------------- the team

function Member({ name, line, state, busy, warn, off, onOpen }: { name: string; line: string; state: string; busy?: boolean; warn?: boolean; off?: boolean; onOpen: () => void }) {
  return (
    <li>
      <button className={`member${busy ? " member-busy" : ""}`} onClick={onOpen}>
        <Face name={name} size={46} busy={busy} off={off} />
        <b>{name}</b>
        <span>{line}</span>
        <small className={warn ? "member-warn" : ""}>{state}</small>
      </button>
    </li>
  );
}

/** A job straight from here. For other programs also where, because they work in a folder. */
function Give({ who, folders = [], needsFolder, onGiven, off }: { who: string; folders?: string[]; needsFolder?: boolean; onGiven: () => void; off?: boolean }) {
  const act = useAct();
  const [task, setTask] = useState("");
  const [folder, setFolder] = useState(folders[0] ?? "");
  const [busy, setBusy] = useState(false);
  const ready = !!task.trim() && (!needsFolder || !!folder.trim()) && !busy;
  if (off) return null;
  return (
    <form
      className="give"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        setBusy(true);
        // Another program is asked about first. The card for that must not be behind this one.
        if (needsFolder) onGiven();
        void act(() => client.call("agents.give", { who, task: task.trim(), ...(needsFolder ? { folder: folder.trim() } : {}) }, 700000)).then((ok) => (setBusy(false), ok && !needsFolder && onGiven()));
      }}
    >
      <TextArea label="Give it a job" value={task} onChange={setTask} placeholder={needsFolder ? "Fix the login bug and run the tests" : "Three headlines about electric cars from today"} rows={3} width="100%" />
      {needsFolder && (
        <>
          <TextInput label="In this folder" value={folder} onChange={setFolder} placeholder="D:\projects\shop" width="100%" autoComplete="off" />
          {folders.length > 1 && (
            <div className="chips" role="group" aria-label="Folders used lately">
              {folders.map((f) => (
                <button type="button" key={f} aria-checked={f === folder} role="radio" title={f} onClick={() => setFolder(f)}>
                  {folderName(f)}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <div className="dialog-acts">
        <Button label="Start" variant="primary" type="submit" isLoading={busy} isDisabled={!ready} />
      </div>
    </form>
  );
}

function New({ onDone }: { onDone: () => void }) {
  const act = useAct();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const ready = !!name.trim() && !!role.trim();
  return (
    <form className="give" onSubmit={(e) => (e.preventDefault(), ready && void act(() => client.createEmployee({ name: name.trim(), role: role.trim() }), `${name.trim()} is ready`).then((ok) => ok && onDone()))}>
      <div className="give-face">
        <Face name={name.trim() || "Scout"} size={72} busy={ready} />
        <TextInput label="Name" value={name} onChange={setName} placeholder="Scout" width="100%" />
      </div>
      <TextArea label="What it does" value={role} onChange={setRole} placeholder="Tracks what our competitors ship each week and sums it up" rows={2} width="100%" />
      <div className="dialog-acts">
        <Button label="Create" variant="primary" type="submit" isDisabled={!ready} />
      </div>
    </form>
  );
}

function Edit({ a, onDone, onGone }: { a: Agent; onDone: () => void; onGone: () => void }) {
  const act = useAct();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(a.name);
  const [role, setRole] = useState(a.role);
  const [how, setHow] = useState(a.instructions);
  const changed = name.trim() !== a.name || role.trim() !== a.role || how !== a.instructions;
  if (!open)
    return (
      <div className="give-more">
        <Button label="Change it" size="sm" variant="ghost" onClick={() => setOpen(true)} />
        <Button label={a.status === "disabled" ? "Switch on" : "Switch off"} size="sm" variant="ghost" onClick={() => void act(() => client.call("employees.update", { id: a.id, status: a.status === "disabled" ? "idle" : "disabled" })).then(onDone)} isDisabled={a.status === "busy"} />
        <Sure label={`Delete ${a.name}`} action="Delete" title={`Delete ${a.name}?`} description="Its record of past work goes with it." onYes={() => act(() => client.call("employees.remove", { id: a.id }), `${a.name} is deleted`).then((ok) => ok && onGone())} />
      </div>
    );
  return (
    <form
      className="give"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && name.trim()) void act(() => client.call("employees.update", { id: a.id, name: name.trim(), role: role.trim(), instructions: how }), `${name.trim()} is updated`).then((ok) => ok && (setOpen(false), onDone()));
      }}
    >
      <TextInput label="Name" value={name} onChange={setName} width="100%" />
      <TextInput label="Job" value={role} onChange={setRole} width="100%" />
      <TextArea label="How it should work" isOptional value={how} onChange={setHow} placeholder="Check their blogs. Answer with a short list and links" rows={3} width="100%" />
      <div className="dialog-acts">
        <Button label="Cancel" variant="ghost" onClick={() => setOpen(false)} />
        <Button label="Save" variant="primary" type="submit" isDisabled={!changed || !name.trim()} />
      </div>
    </form>
  );
}

function Forget({ id, name, onDone }: { id: string; name: string; onDone: () => void }) {
  const act = useAct();
  return (
    <div className="give-more">
      <Sure label={`Remove ${name}`} title={`Remove ${name}?`} description="The program itself stays on this PC. Jini only stops using it." onYes={() => act(() => client.call("coders.remove", { id }), `${name} is removed`).then((ok) => ok && onDone())} />
    </div>
  );
}

/** Known ones that are not on this PC, and a way in for any other. */
function More({ list, onDone }: { list: Coder[]; onDone: () => void }) {
  const act = useAct();
  const [name, setName] = useState("");
  const [line, setLine] = useState("");
  const ready = !!name.trim() && !!line.trim();
  return (
    <>
      <Rows items={list} id={(c) => c.id}>
        {(c) => (
          <>
            <Face name={c.name} size={32} off />
            <RowText title={c.name} />
            <Do reload={onDone} x={{ id: `coder:${c.id}`, kind: "coder", name: c.name, about: "", state: "missing", link: c.site, can: ["claude", "codex", "opencode"].includes(c.id) ? "get" : undefined }} />
          </>
        )}
      </Rows>
      <form className="give" onSubmit={(e) => (e.preventDefault(), ready && void act(() => client.call("coders.add", { name, line }), `${name.trim()} is on your team`).then((ok) => ok && (setName(""), setLine(""), onDone())))}>
        <TextInput label="Another one" value={name} onChange={setName} placeholder="Its name" width="100%" />
        <TextInput label="The command that starts it" value={line} onChange={setLine} placeholder="myagent acp" width="100%" autoComplete="off" />
        <div className="dialog-acts">
          <Button label="Add" type="submit" isDisabled={!ready} />
        </div>
      </form>
    </>
  );
}

function OutsideSwitch() {
  const act = useAct();
  const r = useRpc(() => client.call<{ on: boolean }>("agents.outside"));
  if (!r.data) return <span />;
  return <Switch label="Also show Claude Code and Codex when you start them yourself" description="Read on this PC only, never sent anywhere" value={r.data.on} changeAction={async (on) => void (await act(() => client.call("agents.outside", { on })).then(r.reload))} />;
}

// -------------------------------------------------------------------- past work

function Whole({ r }: { r: Run }) {
  const [tone, word] = ENDED[r.status];
  return (
    <div className="give work-in">
      <p>{r.task}</p>
      <Dot tone={tone}>{r.status === "running" ? <Elapsed since={r.startedAt} /> : `${word}, ${when(r.startedAt)}`}</Dot>
      {r.plan && (
        <ul className="plan-list">
          {r.plan.map((p, i) => (
            <li key={i} className={`todo todo-${p.done ? "completed" : p.now ? "in_progress" : "pending"}`}>
              <span aria-hidden />
              {p.text}
            </li>
          ))}
        </ul>
      )}
      {r.view && <Button label={r.status === "running" ? "Watch it work" : "See its terminal"} size="sm" variant="ghost" onClick={() => void showTerminal(r.view!)} />}
      {r.steps.length > 0 && <Steps small live={r.status === "running"} since={r.startedAt} items={itemsOf(r)} />}
      {r.result && <p>{r.result}</p>}
    </div>
  );
}

/** The same conversation goes on: the program still knows what it did. */
function GoOn({ r, onGiven }: { r: Run; onGiven: () => void }) {
  const act = useAct();
  const [task, setTask] = useState("");
  const send = () => (onGiven(), void act(() => client.call("agents.give", { who: r.who, task: task.trim(), folder: r.folder, again: true }, 700000)));
  return (
    <form className="give" onSubmit={(e) => (e.preventDefault(), task.trim() && send())}>
      <TextArea label={`Tell ${r.name} what is next`} value={task} onChange={setTask} placeholder="Good. Now add a test for it" rows={2} width="100%" />
      <div className="dialog-acts">
        <Button label="Send" variant="primary" type="submit" isDisabled={!task.trim()} />
      </div>
    </form>
  );
}

const itemsOf = (x: Run): Item[] => x.steps.filter((s) => !/^Plan: /.test(s.what)).map((s, i): Item => ({ kind: "tool", id: `${x.id}${i}`, tool: s.tool ?? "step", title: s.what === s.tool ? undefined : s.what, status: s.status, message: s.out ?? s.note, args: s.args, target: targetOf(s.args), startedAt: s.startedAt, ms: s.ms }));

/** What it did before. */
function Past({ who }: { who: string }) {
  const r = useRpc(() => client.call<Run[]>("runs.of", { who }), [who]);
  const [open, setOpen] = useState("");
  useCoreEvent((e) => {
    if (e.type === "run.updated" && (e.run as Run).who === who) r.reload();
  });
  if (!r.data?.length) return null;
  return (
    <ul className="work">
      {r.data.slice(0, 8).map((x) => {
        const [tone, word] = ENDED[x.status];
        const shown = open === x.id;
        return (
          <li key={x.id}>
            <button aria-expanded={shown} onClick={() => setOpen(shown ? "" : x.id)}>
              <Dot tone={tone} />
              <span>{x.task}</span>
              <small>{x.status === "running" ? nowLine(x) : `${word}, ${when(x.startedAt)}`}</small>
            </button>
            {shown && (
              <div className="work-in">
                {x.steps.length > 0 && <Steps small live={x.status === "running"} since={x.startedAt} items={itemsOf(x)} />}
                {x.result && <p>{x.result}</p>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const stepText = (s: Run["steps"][number]) => {
  if (!s.tool || s.what !== s.tool) return s.what;
  const target = targetOf(s.args);
  return `${stepName(s.tool, s.status, target)}${target ? ` ${target}` : ""}${s.note && s.status !== "ok" && s.status !== "running" ? `. ${s.note}` : ""}`;
};
