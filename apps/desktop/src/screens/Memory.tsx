import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Background, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AlarmClock, AppWindow, Bot, FileText, Hash, Lightbulb, ListChecks, MessageSquare, PlaySquare, Plug, Sparkles, User, UserRound, Wrench, X, type LucideIcon } from "lucide-react";
import { client } from "../api";
import * as chats from "../chat";
import { Blank, count, ease, Offline, Page, Rows, RowText, Sure, Waiting, when } from "../components/Page";
import { useAct, useCoreEvent, useOnline, useRpc } from "../hooks";
import { go } from "../nav";

type Kind = "you" | "person" | "topic" | "app" | "profile" | "chat" | "reminder" | "agent" | "skill" | "plugin" | "routine" | "job" | "howto" | "file";
interface Thing {
  id: string;
  kind: Kind;
  name: string;
  uses: number;
  ties: number;
}
interface Tie {
  a: string;
  rel: string;
  b: string;
  weight: number;
}
interface MapData {
  things: Thing[];
  ties: Tie[];
  counts: Record<string, number>;
  learning: boolean;
}
interface Fact {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  layer: "working" | "episodic" | "core";
  createdAt: number;
  via?: "told" | "chat" | "correction";
  chat?: string;
}
/** A way of doing something that worked, checked at the time. */
interface HowTo {
  steps: { text: string; who?: string }[];
  avoid: string[];
  worked: number;
  failed: number;
  from: string;
}
interface Learned {
  id: string;
  name: string;
  usedAt: number;
  data: HowTo;
}
interface About {
  thing: { id: string; kind: Kind; name: string; note: string; uses: number; usedAt: number; data: { when?: string } & Partial<HowTo> };
  facts: Fact[];
  ties: { rel: string; out: boolean; id: string; kind: Kind; name: string }[];
}
interface Hits {
  facts: { id: string; text: string }[];
  things: { id: string; kind: Kind; name: string }[];
  chats: { id: string; title: string; text: string; at: number }[];
}

const KIND: Record<Kind, [LucideIcon, string]> = {
  you: [User, "You"],
  person: [UserRound, "Person"],
  topic: [Hash, "Topic"],
  app: [AppWindow, "App"],
  profile: [AppWindow, "Browser profile"],
  chat: [MessageSquare, "Chat"],
  reminder: [AlarmClock, "Reminder"],
  agent: [Bot, "Agent"],
  skill: [Wrench, "Skill"],
  plugin: [Plug, "Plugin"],
  routine: [PlaySquare, "Routine"],
  job: [ListChecks, "Task"],
  howto: [Lightbulb, "How it did something"],
  file: [FileText, "File"]
};
const ORDER: Kind[] = ["person", "topic", "reminder", "routine", "agent", "app", "profile", "skill", "plugin", "howto", "file", "job", "chat"];
const KEEP: Record<Fact["layer"], string> = { core: "Kept for good", episodic: "Fades if it never comes up", working: "Only for today" };

const FROM: Record<NonNullable<Fact["via"]>, string> = { told: "You told Jini,", chat: "Picked up from a chat,", correction: "From how you corrected Jini," };

type Dotted = Node<{ kind: Kind; name: string; state: "" | "on" | "near" | "far" }, "thing">;

function ThingNode({ data }: NodeProps<Dotted>) {
  const Icon = KIND[data.kind][0];
  return (
    <div className={`thing thing-${data.kind}${data.state ? ` is-${data.state}` : ""}`}>
      <Handle type="target" position={Position.Top} />
      <Icon size={13} strokeWidth={1.8} aria-hidden />
      <span>{data.name}</span>
      <Handle type="source" position={Position.Top} />
    </div>
  );
}
const NODES = { thing: ThingNode };

/** Rings around you: what is tied to you first, then what is tied to that, next to the thing it belongs to. */
function place(m: MapData): Map<string, { x: number; y: number }> {
  const near = new Map<string, string[]>();
  for (const t of m.ties) {
    near.set(t.a, [...(near.get(t.a) ?? []), t.b]);
    near.set(t.b, [...(near.get(t.b) ?? []), t.a]);
  }
  const kind = new Map(m.things.map((t) => [t.id, ORDER.indexOf(t.kind)]));
  const by = (a: string, b: string) => (kind.get(a) ?? 0) - (kind.get(b) ?? 0) || a.localeCompare(b);
  const kids = new Map<string, string[]>();
  const seen = new Set(["you"]);
  let ring = ["you"];
  while (ring.length) {
    const next: string[] = [];
    for (const id of ring) {
      const mine = (near.get(id) ?? []).filter((x) => !seen.has(x) && kind.has(x)).sort(by);
      const own = [...new Set(mine)];
      own.forEach((x) => seen.add(x));
      kids.set(id, own);
      next.push(...own);
    }
    ring = next;
  }
  // Islands that nothing ties to you still get a place.
  const lost = m.things.filter((t) => !seen.has(t.id)).map((t) => t.id).sort(by);
  kids.set("you", [...(kids.get("you") ?? []), ...lost]);
  const size = (id: string): number => Math.max(1, (kids.get(id) ?? []).reduce((n, k) => n + size(k), 0));
  const out = new Map<string, { x: number; y: number }>([["you", { x: 0, y: 0 }]]);
  const first = Math.max(135, size("you") * 9);
  const spread = (id: string, from: number, to: number, depth: number) => {
    const all = kids.get(id) ?? [];
    const total = all.reduce((n, k) => n + size(k), 0) || 1;
    let at = from;
    all.forEach((k, i) => {
      const part = ((to - from) * size(k)) / total;
      const mid = at + part / 2;
      // Every other one a little further out, so names have room.
      const r = first + (depth - 1) * 105 + (i % 2) * (depth === 1 && all.length > 9 ? 62 : 0);
      out.set(k, { x: Math.cos(mid) * r * 1.9, y: Math.sin(mid) * r });
      spread(k, at, at + part, depth + 1);
      at += part;
    });
  };
  spread("you", -Math.PI, Math.PI, 1);
  settle(out, m, kids);
  return out;
}

const wide = (name: string) => Math.min(190, 46 + name.length * 7) + 16;
const HIGH = 42;

/** Pulls everything as close to what it belongs to as names allow without covering each other. */
function settle(at: Map<string, { x: number; y: number }>, m: MapData, kids: Map<string, string[]>) {
  const n = m.things.filter((t) => at.has(t.id)).map((t) => ({ p: at.get(t.id)!, w: wide(t.name), you: t.id === "you" }));
  const ropes = [...kids].flatMap(([a, all]) => all.map((b) => [at.get(a)!, at.get(b)!] as const));
  for (let round = 0; round < 290; round++) {
    // The last rounds only make room.
    const pull = round < 220 ? 0.09 * (1 - round / 260) : 0;
    for (const [a, b] of ropes) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx / 1.7, dy) || 1;
      const f = ((d - 92) / d) * pull;
      b.x -= dx * f;
      b.y -= dy * f;
      if (a !== at.get("you")) {
        a.x += dx * f * 0.35;
        a.y += dy * f * 0.35;
      }
    }
    for (let i = 0; i < n.length; i++)
      for (let j = i + 1; j < n.length; j++) {
        const a = n[i]!;
        const b = n[j]!;
        const dx = b.p.x - a.p.x || (j % 2 ? 0.5 : -0.5);
        const dy = b.p.y - a.p.y || (i % 2 ? 0.5 : -0.5);
        const ox = (a.w + b.w) / 2 - Math.abs(dx);
        const oy = HIGH - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        // Move along whichever way is shorter.
        const [mx, my] = ox < oy * 2.2 ? [(Math.sign(dx) * ox) / 2, 0] : [0, (Math.sign(dy) * oy) / 2];
        const [ka, kb] = a.you ? [0, 2] : b.you ? [2, 0] : [1, 1];
        a.p.x -= mx * ka;
        a.p.y -= my * ka;
        b.p.x += mx * kb;
        b.p.y += my * kb;
      }
  }
}

export function Memory() {
  const online = useOnline();
  const r = useRpc(() => client.call<MapData>("fabric.map"));
  const facts = useRpc(() => client.call<Fact[]>("memory.list"));
  const learned = useRpc(() => client.call<Learned[]>("memory.learned"));
  const [view, setView] = useState("map");
  const [pick, setPick] = useState("");
  const [find, setFind] = useState("");
  const act = useAct();
  const reload = () => {
    r.reload();
    facts.reload();
    learned.reload();
  };
  useCoreEvent((e) => {
    if (e.type === "memory.changed" || e.type === "world.changed" || (e.type === "job.updated" && !["working", "waiting"].includes((e.job as { state: string }).state))) reload();
  });
  const m = r.data;
  const spots = useMemo(() => (m ? place(m) : null), [m]);
  const close = useMemo(() => new Set((m?.ties ?? []).flatMap((t) => (t.a === pick ? [t.b] : t.b === pick ? [t.a] : []))), [m, pick]);
  const nodes = useMemo<Dotted[]>(
    () => (m && spots ? m.things.flatMap((t) => (spots.has(t.id) ? [{ id: t.id, type: "thing" as const, position: spots.get(t.id)!, data: { kind: t.kind, name: t.name, state: !pick ? "" : t.id === pick ? "on" : close.has(t.id) ? "near" : "far" } } as Dotted] : [])) : []),
    [m, spots, pick, close]
  );
  const edges = useMemo<Edge[]>(
    () => (m?.ties ?? []).map((t) => {
      const on = !!pick && (t.a === pick || t.b === pick);
      return { id: `${t.a}|${t.rel}|${t.b}`, source: t.a, target: t.b, type: "straight", className: on ? "tie-on" : pick ? "tie-far" : undefined, label: on && t.rel !== "has" ? t.rel : undefined };
    }),
    [m, pick]
  );
  const searching = find.trim().length > 1;

  return (
    <Page
      title="Memory"
      about="What Jini knows and what it worked out. Kept on this PC, and given to your language model when you chat"
      wide
      actions={
        online &&
        m && (
          <>
            <TextInput label="Search memory" isLabelHidden value={find} onChange={setFind} placeholder="Search" size="sm" width={220} autoComplete="off" />
            <SegmentedControl label="View" size="sm" value={view} onChange={setView}>
              <SegmentedControlItem value="map" label="Map" />
              <SegmentedControlItem value="list" label="List" />
            </SegmentedControl>
          </>
        )
      }
    >
      {!online ? (
        <Offline />
      ) : r.err ? (
        <Blank tone="bad" title="That didn't load" hint={r.err} action={<Button label="Try again" size="sm" onClick={reload} />} />
      ) : !m ? (
        <Waiting />
      ) : (
        <>
          <div className="section section-body between">
            <Switch
              label="Let Jini learn"
              description="From what you say, how you correct it and which way of doing a job worked. Never passwords, PINs or card numbers. It never changes what Jini is allowed to do"
              value={m.learning}
              changeAction={async (on) => void (await act(() => client.call("memory.setLearning", { on })).then(r.reload))}
            />
            <div className="memory-count">
              <p className="hush">{[count(m.counts.facts ?? 0, "fact"), count(learned.data?.length ?? 0, "way that worked", "ways that worked")].join(", ")}</p>
              <Sure
                label="Forget everything Jini learned"
                action="Forget all"
                title="Forget everything?"
                description="Every fact and every way of doing things Jini learned goes. Chats, reminders and agents stay. Facts can be put back for a week, under What Jini did."
                isDisabled={!(m.counts.facts || learned.data?.length)}
                onYes={() => act(() => client.call("memory.forgetAll"), "Everything learned is forgotten").then(reload)}
              />
            </div>
          </div>
          <div className={`memory${pick ? " memory-open" : ""}`}>
            {searching ? (
              <Found query={find.trim()} onPick={setPick} />
            ) : view === "list" ? (
              <FactList facts={facts.data ?? []} learned={learned.data ?? []} onPick={(name) => setPick(m.things.find((t) => t.name.toLowerCase() === name.toLowerCase())?.id ?? "you")} onGone={reload} />
            ) : m.things.length < 2 ? (
              <Blank title="Nothing here yet" hint="Tell Jini about yourself, your people and your plans, and they show up here" action={<Button label="Go to chat" size="sm" onClick={() => go("home")} />} />
            ) : (
              <div className="flow memory-map">
                <ReactFlow nodes={nodes} edges={edges} nodeTypes={NODES} onNodeClick={(_, n) => setPick(n.id === pick ? "" : n.id)} onPaneClick={() => setPick("")} nodeOrigin={[0.5, 0.5]} fitView fitViewOptions={{ maxZoom: 1.35, padding: 0.12 }} minZoom={0.15} colorMode="dark" nodesConnectable={false} nodesDraggable={false} edgesFocusable={false} onlyRenderVisibleElements>
                  <Background color="#262b29" gap={24} size={1} />
                  <Controls showInteractive={false} />
                </ReactFlow>
              </div>
            )}
            <AnimatePresence>
              {pick && (
                <motion.aside key="card" className="section memory-card" aria-label="What Jini knows" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }} transition={{ duration: 0.24, ease }}>
                  <Card id={pick} onPick={setPick} onGone={reload} />
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        </>
      )}
    </Page>
  );
}

function Card({ id, onPick, onGone }: { id: string; onPick: (id: string) => void; onGone: () => void }) {
  const act = useAct();
  const r = useRpc(() => client.call<About | null>("fabric.about", { id }).then((about) => ({ id, about })), [id]);
  useCoreEvent((e) => {
    if (e.type === "memory.changed") r.reload();
  });
  useEffect(() => {
    // Forgotten somewhere else while it was open.
    if (r.data?.id === id && !r.data.about) onPick("");
  }, [r.data]);
  const a = r.data?.about;
  if (r.err) return <Blank tone="bad" title="That didn't load" hint={r.err} />;
  if (!a || a.thing.id !== id) return <Waiting rows={2} />;
  const [Icon, what] = KIND[a.thing.kind];
  const person = a.thing.kind === "person" || a.thing.kind === "topic";
  return (
    <>
      <header className="section-head">
        <div>
          <h2 className="memory-name">
            <Icon size={16} strokeWidth={1.8} aria-hidden />
            {a.thing.name}
          </h2>
          <p>{[a.thing.kind === "you" ? "" : what, a.thing.data.when ?? "", a.thing.usedAt ? `last used ${when(a.thing.usedAt)}` : ""].filter(Boolean).join(", ")}</p>
        </div>
        <IconButton label="Close" icon={<X size={16} />} size="sm" variant="ghost" onClick={() => onPick("")} />
      </header>
      <div className="section-body stack">
        {a.facts.length > 0 && (
          <Rows items={a.facts} id={(f) => f.id}>
            {(f) => <FactRow f={f} onGone={() => (r.reload(), onGone())} />}
          </Rows>
        )}
        {a.thing.note && (
          <div className="tips">
            <Sparkles size={14} aria-hidden />
            <ul>
              {a.thing.note.split("\n").map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            <Button label="Forget these tips" size="sm" variant="ghost" onClick={() => void act(() => client.call("fabric.setNote", { id, note: "" }), "Tips forgotten").then(r.reload)}>
              Forget
            </Button>
          </div>
        )}
        {a.ties.length > 0 && (
          <ul className="ties">
            {a.ties.map((t) => {
              const I = KIND[t.kind][0];
              return (
                <li key={`${t.id}${t.rel}${t.out}`}>
                  <button onClick={() => onPick(t.id)}>
                    <I size={13} strokeWidth={1.8} aria-hidden />
                    <span>{t.name}</span>
                    <small>{t.rel === "about" ? (t.kind === "chat" ? "came up in" : "speaks of") : t.rel}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {a.thing.kind === "howto" && <Way h={a.thing.data as HowTo} />}
        {!a.facts.length && !a.ties.length && !a.thing.note && a.thing.kind !== "howto" && <p className="hush">Nothing more is known yet</p>}
        <div className="page-acts">
          {a.thing.kind === "chat" && <Button label="Open this chat" size="sm" onClick={() => (void chats.open(id.replace(/^chat:/, "")), go("home"))} />}
          {a.thing.kind === "howto" && <Sure label={`Forget how ${a.thing.name} was done`} action="Forget" title="Forget this way?" description="Next time Jini works it out from the start." onYes={() => act(() => client.call("fabric.forget", { id }), "Forgotten").then(() => (onPick(""), onGone()))} />}
          {person && <Sure label={`Forget ${a.thing.name}`} action="Forget" title={`Forget ${a.thing.name}?`} description={`${a.facts.length ? `${count(a.facts.length, "fact")} will be gone. ` : ""}This cannot be undone.`} onYes={() => act(() => client.call("fabric.forget", { id }), `Forgot ${a.thing.name}`).then(() => (onPick(""), onGone()))} />}
        </div>
      </div>
    </>
  );
}

function FactRow({ f, onGone, bare }: { f: Fact; onGone: () => void; bare?: boolean }) {
  const act = useAct();
  const text = `${/^(user|me|i)$/i.test(f.subject) ? "You" : f.subject}: ${f.predicate} ${f.object}`;
  return (
    <>
      <RowText title={bare ? `${f.predicate} ${f.object}` : text} meta={`${FROM[f.via ?? "told"]} ${when(f.createdAt)}. ${KEEP[f.layer]}`} />
      <Sure label={`Forget: ${text}`} action="Forget" title="Forget this?" description={text} onYes={() => act(() => client.call("memory.forgetOne", { id: f.id }), "Forgotten").then(onGone)} />
    </>
  );
}

/** The steps that worked, and what did not. */
function Way({ h }: { h: HowTo }) {
  return (
    <div className="way">
      <p className="hush">
        From “{h.from}”. Worked {h.worked === 1 ? "once" : `${h.worked} times`}
        {h.failed ? `, didn't work ${h.failed === 1 ? "once" : `${h.failed} times`}` : ""}
      </p>
      <ol>
        {h.steps.map((s, i) => (
          <li key={i}>
            <span>
              {s.text}
              {s.who && s.who !== "Jini" ? ` (${s.who})` : ""}
            </span>
          </li>
        ))}
      </ol>
      {h.avoid.length > 0 && <p className="hush">Did not work: {h.avoid.join("; ")}</p>}
    </div>
  );
}

function FactList({ facts, learned, onPick, onGone }: { facts: Fact[]; learned: Learned[]; onPick: (name: string) => void; onGone: () => void }) {
  const groups = useMemo(() => {
    const by = new Map<string, Fact[]>();
    for (const f of facts) {
      const who = /^(user|me|i)$/i.test(f.subject) ? "You" : f.subject;
      by.set(who, [...(by.get(who) ?? []), f]);
    }
    return [...by].sort(([a, x], [b, y]) => Number(b === "You") - Number(a === "You") || y.length - x.length || a.localeCompare(b));
  }, [facts]);
  const act = useAct();
  const ways = useRpc(() => client.call<{ on: boolean }>("memory.ways"));
  if (!groups.length && !learned.length) return <Blank title="No facts yet" hint="Things you tell Jini about yourself are listed here" />;
  return (
    <div className="memory-list">
      {groups.map(([who, list]) => (
        <section key={who} className="section" aria-label={who}>
          <header className="section-head">
            <button className="link" onClick={() => onPick(who)}>
              {who}
            </button>
          </header>
          <div className="section-body flush">
            <Rows items={list} id={(f) => f.id}>
              {(f) => <FactRow f={f} onGone={onGone} bare />}
            </Rows>
          </div>
        </section>
      ))}
      {learned.length > 0 && (
        <section className="section" aria-label="Ways that worked">
          <header className="section-head">
            <div>
              <h2>Ways that worked</h2>
              <p>How Jini did jobs that turned out right. In tests, planning with these made jobs neither faster nor better, so that part starts switched off</p>
            </div>
          </header>
          {ways.data && (
            <div className="section-body">
              <Switch label="Look here when planning something like it" value={ways.data.on} changeAction={async (on) => void (await act(() => client.call("memory.ways", { on })).then(ways.reload))} />
            </div>
          )}
          <div className="section-body flush">
            <Rows items={learned} id={(h) => h.id}>
              {(h) => (
                <>
                  <div className="row-text">
                    <strong>{h.name}</strong>
                    <Way h={h.data} />
                  </div>
                  <Sure label={`Forget how ${h.name} was done`} action="Forget" title="Forget this way?" description="Next time Jini works it out from the start." onYes={() => act(() => client.call("fabric.forget", { id: h.id }), "Forgotten").then(onGone)} />
                </>
              )}
            </Rows>
          </div>
        </section>
      )}
    </div>
  );
}

function Found({ query, onPick }: { query: string; onPick: (id: string) => void }) {
  const r = useRpc(() => client.call<Hits>("fabric.search", { query }), [query]);
  const h = r.data;
  if (r.err) return <Blank tone="bad" title="That didn't load" hint={r.err} />;
  if (!h) return <Waiting />;
  if (!h.facts.length && !h.things.length && !h.chats.length) return <Blank title={`Nothing about "${query}"`} hint="Try another word for it" />;
  return (
    <div className="section section-body flush">
      <ul className="ties ties-found">
        {h.things.map((t) => {
          const I = KIND[t.kind][0];
          return (
            <li key={t.id}>
              <button onClick={() => onPick(t.id)}>
                <I size={13} strokeWidth={1.8} aria-hidden />
                <span>{t.name}</span>
                <small>{KIND[t.kind][1]}</small>
              </button>
            </li>
          );
        })}
        {h.facts.map((f) => (
          <li key={f.id}>
            <p>{f.text.replace(/^user /i, "You: ")}</p>
          </li>
        ))}
        {h.chats.map((c) => (
          <li key={c.id}>
            <button onClick={() => (void chats.open(c.id), go("home"))}>
              <MessageSquare size={13} strokeWidth={1.8} aria-hidden />
              <span>{c.title}</span>
              <small>{c.text}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
