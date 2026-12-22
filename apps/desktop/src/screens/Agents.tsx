import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@astryxdesign/core/Button";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client } from "../api";
import { Blank, count, Dot, ease, Gate, Page, Rows, RowText, Section, Sure, when, type Tone } from "../components/Page";
import { useAct, useCoreEvent, useOnline, useRpc } from "../hooks";
import { targetOf } from "../chat";
import { stepName } from "../words";

interface Agent {
  id: string;
  name: string;
  role: string;
  instructions: string;
  status: "idle" | "busy" | "disabled";
  stats: { done: number; failed: number };
}
export interface Run {
  id: string;
  who: string;
  name: string;
  task: string;
  status: "running" | "done" | "failed" | "stopped";
  steps: { what: string; tool?: string; args?: unknown; status: string; note?: string }[];
  result: string;
  startedAt: number;
}
interface Coder {
  id: string;
  name: string;
  installed: boolean;
  signedIn?: boolean;
  signInHelp: string;
  site: string;
  running: number;
}

const ENDED: Record<Run["status"], [Tone, string]> = { running: ["live", "Working on it"], done: ["ok", "Done"], failed: ["bad", "Didn't work"], stopped: ["warn", "Stopped"] };

export function Agents() {
  return (
    <Page title="Agents" about="Helpers with one job each, and the coding agents on this PC. Jini hands work to them">
      <Own />
      <Coding />
    </Page>
  );
}

function Own() {
  const online = useOnline();
  const r = useRpc(() => client.employees() as unknown as Promise<Agent[]>);
  const act = useAct();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [open, setOpen] = useState("");
  useCoreEvent((e) => {
    if (e.type === "employee.created" || e.type === "employee.removed" || e.type === "run.updated") r.reload();
  });
  const ready = online && !!name.trim() && !!role.trim();
  const add = () => act(() => client.createEmployee({ name: name.trim(), role: role.trim() }), `${name.trim()} is ready`).then((ok) => ok && (setName(""), setRole(""), r.reload()));

  return (
    <Section title="Your agents" about='Ask for one by name in the chat, like "have Scout look into this"'>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void add();
        }}
      >
        <TextInput label="Name" value={name} onChange={setName} placeholder="Scout" isDisabled={!online} width={200} />
        <TextInput label="Job" value={role} onChange={setRole} placeholder="Track what competitors ship each week" isDisabled={!online} width="100%" containerClassName="grow" />
        <Button label="Create" variant="primary" type="submit" isDisabled={!ready} />
      </form>
      <Gate r={r} empty={<Blank title="No agents yet" hint={'You can also say "make an agent that tracks my invoices"'} />}>
        {(d) => (
          <Rows items={d} id={(a) => a.id}>
            {(a) => (
              <div className="unfold">
                <button className="unfold-head" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? "" : a.id)}>
                  <Dot tone={a.status === "busy" ? "live" : a.status === "disabled" ? "bad" : "off"} />
                  <RowText title={a.name} meta={a.status === "busy" ? "Working now" : a.status === "disabled" ? "Switched off" : a.stats.done + a.stats.failed ? `${count(a.stats.done, "job")} done${a.stats.failed ? `, ${a.stats.failed} failed` : ""}` : "Not used yet"}>
                    {a.role}
                  </RowText>
                </button>
                <Unfold open={open === a.id}>
                  <Edit a={a} onDone={r.reload} />
                  <Work who={a.id} />
                </Unfold>
              </div>
            )}
          </Rows>
        )}
      </Gate>
    </Section>
  );
}

function Unfold({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div className="unfold-body" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.24, ease }}>
          <div className="stack">{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Edit({ a, onDone }: { a: Agent; onDone: () => void }) {
  const act = useAct();
  const [name, setName] = useState(a.name);
  const [role, setRole] = useState(a.role);
  const [how, setHow] = useState(a.instructions);
  const changed = name.trim() !== a.name || role.trim() !== a.role || how !== a.instructions;
  return (
    <form
      className="stack wide-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && name.trim()) void act(() => client.call("employees.update", { id: a.id, name: name.trim(), role: role.trim(), instructions: how }), `${name.trim()} is updated`).then(onDone);
      }}
    >
      <div className="pair-of-fields">
        <TextInput label="Name" value={name} onChange={setName} width="100%" />
        <TextInput label="Job" value={role} onChange={setRole} width="100%" />
      </div>
      <TextArea label="How it should work" isOptional value={how} onChange={setHow} placeholder="Check their blogs. Answer with a short list and links" rows={3} width="100%" />
      <div className="page-acts">
        <Button label="Save" type="submit" size="sm" isDisabled={!changed || !name.trim()} />
        <Button label={a.status === "disabled" ? "Switch on" : "Switch off"} size="sm" variant="ghost" onClick={() => void act(() => client.call("employees.update", { id: a.id, status: a.status === "disabled" ? "idle" : "disabled" })).then(onDone)} isDisabled={a.status === "busy"} />
        <Sure label={`Delete ${a.name}`} action="Delete" title={`Delete ${a.name}?`} description="Its record of past work goes with it." onYes={() => act(() => client.call("employees.remove", { id: a.id }), `${a.name} is deleted`).then(onDone)} />
      </div>
    </form>
  );
}

/** What it is doing now, and what it did before. */
export function Work({ who, onStop }: { who: string; onStop?: (id: string) => void }) {
  const r = useRpc(() => client.call<Run[]>("runs.of", { who }), [who]);
  const [open, setOpen] = useState("");
  useCoreEvent((e) => {
    if (e.type === "run.updated" && (e.run as Run).who === who) r.reload();
  });
  if (!r.data?.length) return <p className="hush">No work yet</p>;
  return (
    <ul className="work">
      {r.data.map((x) => {
        const [tone, word] = ENDED[x.status];
        const now = x.status === "running" ? x.steps.filter((s) => s.status === "running").at(-1) : undefined;
        const shown = open === x.id || x.status === "running";
        return (
          <li key={x.id}>
            <button aria-expanded={shown} onClick={() => setOpen(open === x.id ? "" : x.id)}>
              <Dot tone={tone} />
              <span>{x.task}</span>
              <small>{x.status === "running" && now ? stepText(now) : `${word}, ${when(x.startedAt)}`}</small>
            </button>
            {shown && (
              <div className="work-in">
                {x.steps.length > 0 && (
                  <ol>
                    {x.steps.slice(-12).map((s, i) => (
                      <li key={i} className={`work-${s.status === "ok" ? "ok" : s.status === "running" ? "run" : "bad"}`}>
                        {stepText(s)}
                      </li>
                    ))}
                  </ol>
                )}
                {x.result && <p>{x.result}</p>}
                {x.status === "running" && onStop && <Button label="Stop" size="sm" onClick={() => onStop(x.id)} />}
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

function Coding() {
  const act = useAct();
  const r = useRpc(() => client.call<Coder[]>("coders.list"));
  const [open, setOpen] = useState("");
  const [busy, setBusy] = useState("");
  useCoreEvent((e) => {
    if (e.type === "run.updated" && String((e.run as Run).who).startsWith("code:")) r.reload();
  });
  const check = async (c: Coder) => {
    setBusy(c.id);
    await act(async () => {
      const x = await client.call<{ ok: boolean; say: string }>("coders.check", { id: c.id }, 400000);
      if (!x.ok) throw new Error(x.say);
    }, `${c.name} is ready`);
    setBusy("");
    r.reload();
  };
  return (
    <Section title="Coding agents" about='They keep their own sign-in. Say "have Codex fix the tests in D:\shop" and Jini passes on what they ask you'>
      <Gate r={r} empty={null}>
        {(d) => (
          <Rows items={d} id={(c) => c.id}>
            {(c) => (
              <div className="unfold">
                <div className="unfold-line">
                  <button className="unfold-head" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? "" : c.id)} disabled={!c.installed}>
                    <Dot tone={c.running ? "live" : !c.installed ? "off" : c.signedIn === false ? "warn" : c.signedIn ? "ok" : "off"} />
                    <RowText title={c.name} meta={!c.installed ? "Not on this PC" : c.running ? "Working now" : c.signedIn === false ? "Needs you to sign in" : c.signedIn ? "Ready" : "Found, not tried yet"}>
                      {c.installed && c.signedIn === false ? c.signInHelp : undefined}
                    </RowText>
                  </button>
                  {c.installed ? (
                    c.signedIn !== true && !c.running && <Button label="Check" size="sm" onClick={() => void check(c)} isLoading={busy === c.id} />
                  ) : (
                    <Button label={`Get ${c.name}`} size="sm" variant="ghost" onClick={() => void act(() => client.call("link.open", { url: c.site }))}>
                      Get it
                    </Button>
                  )}
                </div>
                <Unfold open={open === c.id && c.installed}>
                  <Work who={`code:${c.id}`} onStop={(id) => void act(() => client.call("coders.stop", { runId: id }))} />
                </Unfold>
              </div>
            )}
          </Rows>
        )}
      </Gate>
    </Section>
  );
}
