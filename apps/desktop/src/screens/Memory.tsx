import { useEffect, useMemo, useRef, useState } from "react";
import { Background, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { useToast } from "@astryxdesign/core/Toast";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AlarmClock, AppWindow, Bot, BriefcaseBusiness, Compass, FileText, Hash, Heart, Lightbulb, ListChecks, MessageSquare, Pencil, PlaySquare, Plug, Shapes, Sparkles, Trash2, User, UserRound, UsersRound, Wrench, type LucideIcon } from "lucide-react";
import { client } from "../api";
import * as chats from "../chat";
import { Focus } from "../components/Focus";
import { Blank, count, Offline, Page, Rows, Sure, Waiting, when } from "../components/Page";
import { useAct, useOnline, useRpc } from "../hooks";
import { useLight } from "../look";
import { go } from "../nav";

type Kind = "you" | "fact" | "person" | "topic" | "app" | "profile" | "chat" | "reminder" | "agent" | "skill" | "plugin" | "routine" | "job" | "howto" | "file";
interface Thing {
  id: string;
  kind: Kind;
  name: string;
  /** What a fact says, when a reminder goes off, who somebody is. */
  sub?: string;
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
  /** Said the way a person would, and the part that can be changed. */
  lead: string;
  value: string;
  group: Group;
}
type Group = "you" | "people" | "work" | "likes" | "plans" | "more";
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
  fact: [Sparkles, "Fact"],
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
/** What the buttons above the map show and hide. */
const GROUPS: [string, Kind[]][] = [
  ["Facts", ["fact", "topic"]],
  ["People", ["person"]],
  ["Scheduled", ["reminder", "routine"]],
  ["Chats", ["chat"]],
  ["Work", ["job", "howto", "file"]],
  ["Agents and apps", ["agent", "app", "profile", "skill", "plugin"]]
];
const ORDER: Kind[] = ["fact", "person", "topic", "reminder", "routine", "agent", "app", "profile", "skill", "plugin", "howto", "file", "job", "chat"];
/** What there is to know about somebody. An empty one says how to fill it. */
const CARDS: { id: Group; title: string; icon: LucideIcon; about: string; say: string }[] = [
  { id: "you", title: "You", icon: User, about: "Who you are and how you live", say: "I live in Pune and I'm allergic to peanuts" },
  { id: "people", title: "People", icon: UsersRound, about: "Who matters to you", say: "My sister Meera works at a bakery" },
  { id: "work", title: "Work and projects", icon: BriefcaseBusiness, about: "What you do and what you are building", say: "I'm building an app for farmers" },
  { id: "likes", title: "Likes", icon: Heart, about: "What you enjoy, and what you don't", say: "I love old Hindi songs" },
  { id: "plans", title: "Plans", icon: Compass, about: "Where you are heading", say: "I'm saving for a trip to Japan" },
  { id: "more", title: "Everything else", icon: Shapes, about: "What fits nowhere else", say: "" }
];
/** The map starts with you, your people and your facts. The rest is one press away. */
const TUCKED = ["Chats", "Work", "Agents and apps"];
const KEEP: Record<Fact["layer"], string> = { core: "Kept for good", episodic: "Fades if it never comes up", working: "Only for today" };

const FROM: Record<NonNullable<Fact["via"]>, string> = { told: "You told Jini", chat: "Picked up from a chat", correction: "From how you corrected Jini" };

type Dotted = Node<{ kind: Kind; name: string; sub?: string; state: "" | "on" | "near" | "far" }, "thing">;

function ThingNode({ data }: NodeProps<Dotted>) {
  const Icon = KIND[data.kind][0];
  return (
    <div className={`thing thing-${data.kind}${data.state ? ` is-${data.state}` : ""}`}>
      <Handle type="target" position={Position.Top} />
      <Icon size={13} strokeWidth={1.8} aria-hidden />
      <span>
        {data.sub && <small>{data.sub}</small>}
        {data.name}
      </span>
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

const wide = (t: Thing) => Math.min(210, 46 + Math.max(t.name.length * 7, (t.sub?.length ?? 0) * 6)) + 16;
const HIGH = 54;

/** Pulls everything as close to what it belongs to as names allow without covering each other. */
function settle(at: Map<string, { x: number; y: number }>, m: MapData, kids: Map<string, string[]>) {
  const n = m.things.filter((t) => at.has(t.id)).map((t) => ({ p: at.get(t.id)!, w: wide(t), you: t.id === "you" }));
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
  const act = useAct();
  const facts = useRpc(() => client.call<Fact[]>("memory.list"), [], ["changed:memory"]);
  const map = useRpc(() => client.call<MapData>("fabric.map"), [], ["changed:memory", "changed:schedule", "changed:agents", "changed:jobs", "changed:chats"]);
  const learned = useRpc(() => client.call<Learned[]>("memory.learned"), [], ["changed:memory"]);
  const [view, setView] = useState<"cards" | "map">("cards");
  /** The card in front: a group of facts, the ways that worked, or one thing with all that belongs to it. */
  const [open, setOpen] = useState<{ group: Group } | { thing: string } | "ways" | null>(null);
  const [find, setFind] = useState("");
  const reload = () => {
    facts.reload();
    map.reload();
    learned.reload();
  };
  // In the order they were told: a sister comes before what is known about her.
  const all = useMemo(() => facts.data && [...facts.data].sort((a, b) => a.createdAt - b.createdAt), [facts.data]);
  const m = map.data;
  const searching = find.trim().length > 1;
  const thing = open && typeof open === "object" && "thing" in open ? open.thing : "";
  const group = open && typeof open === "object" && "group" in open ? CARDS.find((c) => c.id === open.group) : undefined;
  const ways = learned.data ?? [];

  return (
    <Page
      title="Memory"
      about="What Jini knows about you. Kept on this PC, and shown to your language model when it matters"
      wide
      actions={
        online &&
        all && (
          <>
            <TextInput label="Search memory" isLabelHidden value={find} onChange={setFind} placeholder="Search" size="sm" width={200} autoComplete="off" />
            <Button label={view === "map" ? "Back to the cards" : "See how it connects"} size="sm" variant="ghost" onClick={() => setView(view === "map" ? "cards" : "map")} />
          </>
        )
      }
    >
      {!online ? (
        <Offline />
      ) : facts.err && !all ? (
        <Blank tone="bad" title="That didn't load" hint={facts.err} action={<Button label="Try again" size="sm" onClick={reload} />} />
      ) : !all ? (
        <Waiting />
      ) : searching ? (
        <Found query={find.trim()} onPick={(id) => setOpen({ thing: id })} />
      ) : view === "map" ? (
        m ? <Woven all={m} pick={thing} onPick={(id) => setOpen(id ? { thing: id } : null)} /> : <Waiting />
      ) : (
        <>
          <div className="know">
            {CARDS.map((c) => {
              const mine = all.filter((f) => f.group === c.id);
              return c.id === "more" && !mine.length ? null : <Known key={c.id} c={c} facts={mine} onOpen={() => (mine.length ? setOpen({ group: c.id }) : (chats.write(c.say), go("home")))} />;
            })}
          </div>
          <footer className="know-foot">
            <Switch label="Let Jini learn as you talk" description="Never passwords, PINs or card numbers" value={m?.learning ?? true} changeAction={async (on) => void (await act(() => client.call("memory.setLearning", { on })).then(map.reload))} />
            <div>
              {ways.length > 0 && <Button label={count(ways.length, "way that worked", "ways that worked")} size="sm" variant="ghost" onClick={() => setOpen("ways")} />}
              {(all.length > 0 || ways.length > 0) && (
                <Sure
                  label="Forget everything Jini learned"
                  action="Forget everything"
                  title="Forget everything?"
                  description={`All ${count(all.length, "fact")} and every way of doing things go. Chats, reminders and agents stay. For a week you can put the facts back, under What Jini did.`}
                  onYes={() => act(() => client.call("memory.forgetAll"), "Everything learned is forgotten").then(reload)}
                />
              )}
            </div>
          </footer>
        </>
      )}
      <Focus open={!!group} title={group?.title ?? ""} about={group?.about} onClose={() => setOpen(null)}>
        <Told facts={(all ?? []).filter((f) => f.group === group?.id)} onChanged={reload} />
      </Focus>
      <Focus open={open === "ways"} title="Ways that worked" about="How Jini did jobs that turned out right" onClose={() => setOpen(null)}>
        <Ways list={ways} onGone={reload} />
      </Focus>
      <Focus open={!!thing} title={m?.things.find((t) => t.id === thing)?.name ?? "What Jini knows"} onClose={() => setOpen(null)}>
        <Card id={thing} onPick={(id) => setOpen(id ? { thing: id } : null)} onGone={reload} />
      </Focus>
    </Page>
  );
}

function Known({ c, facts, onOpen }: { c: (typeof CARDS)[number]; facts: Fact[]; onOpen: () => void }) {
  return (
    <button className={`know-card${facts.length ? "" : " know-empty"}`} onClick={onOpen} title={facts.length ? undefined : "Put this in the message box, to change and send"}>
      <span className="know-head">
        <c.icon size={18} strokeWidth={1.7} aria-hidden />
        <b>{c.title}</b>
        {facts.length > 0 && <small>{facts.length}</small>}
      </span>
      {facts.length ? (
        <ul>
          {facts.slice(0, 4).map((f) => (
            <li key={f.id}>
              {f.lead} {f.value}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          Nothing yet. Try saying <q>{c.say}</q>
        </p>
      )}
    </button>
  );
}

/** Facts as sentences. Each can be put right or forgotten where it stands. */
function Told({ facts, onChanged }: { facts: Fact[]; onChanged: () => void }) {
  if (!facts.length) return <p className="hush pad">Nothing left here</p>;
  return (
    <ul>
      {facts.map((f) => (
        <Sentence key={f.id} f={f} onChanged={onChanged} />
      ))}
    </ul>
  );
}

function Sentence({ f, onChanged }: { f: Fact; onChanged: () => void }) {
  const act = useAct();
  const toast = useToast();
  const [edit, setEdit] = useState<string | null>(null);
  const text = `${f.lead} ${f.value}`;
  const forget = () =>
    act(
      () => client.call("memory.forgetOne", { id: f.id }),
      () => {
        const done = toast({ body: "Forgotten", isAutoHide: true, uniqueID: f.id, endContent: <Button label="Undo" size="sm" onClick={() => {
          done();
          void act(() => client.call("memory.restore", { id: f.id })).then(onChanged);
        }} /> });
        onChanged();
      }
    );
  return (
    <li className="told">
      {edit === null ? (
        <>
          <div>
            <p>{text}</p>
            <small title={KEEP[f.layer]}>
              {FROM[f.via ?? "told"]}, {when(f.createdAt)}
            </small>
          </div>
          <button className="mini" aria-label={`Change: ${text}`} title="Change" onClick={() => setEdit(f.value)}>
            <Pencil size={15} />
          </button>
          <button className="mini" aria-label={`Forget: ${text}`} title="Forget" onClick={() => void forget()}>
            <Trash2 size={15} />
          </button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => client.call("memory.change", { id: f.id, value: edit })).then((ok) => ok && (setEdit(null), onChanged()));
          }}
          onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), e.nativeEvent.stopImmediatePropagation(), setEdit(null))}
        >
          <span>{f.lead}</span>
          <input autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} aria-label={`The new text after "${f.lead}"`} />
          <Button label="Save" size="sm" type="submit" isDisabled={!edit.trim()} />
        </form>
      )}
    </li>
  );
}

/** Everything and how it belongs together, with you in the middle. */
function Woven({ all, pick, onPick }: { all: MapData; pick: string; onPick: (id: string) => void }) {
  const light = useLight();
  const [hidden, setHidden] = useState<string[]>(TUCKED);
  // Hiding a kind also takes the lines to it away. What only hung on it moves next to you.
  const m = useMemo<MapData>(() => {
    const off = new Set(GROUPS.filter(([g]) => hidden.includes(g)).flatMap(([, k]) => k));
    const things = all.things.filter((t) => !off.has(t.kind));
    const ids = new Set(things.map((t) => t.id));
    return { ...all, things, ties: all.ties.filter((t) => ids.has(t.a) && ids.has(t.b)) };
  }, [all, hidden]);
  const close = useMemo(() => new Set(m.ties.flatMap((t) => (t.a === pick ? [t.b] : t.b === pick ? [t.a] : []))), [m, pick]);
  const [flow, setFlow] = useState<ReactFlowInstance<Dotted> | null>(null);
  // New things come into view by themselves, unless the person moved the map to look at something.
  const moved = useRef(false);
  const shown = m.things.length;
  useEffect(() => {
    if (!flow || moved.current) return;
    const t = window.setTimeout(() => void flow.fitView({ maxZoom: 1.15, padding: 0.12, duration: 640 }), 120);
    return () => window.clearTimeout(t);
  }, [shown, flow]);
  const have = GROUPS.map(([g, kinds]) => [g, all.things.filter((t) => kinds.includes(t.kind)).length] as const).filter(([, n]) => n > 0);
  const spots = useMemo(() => place(m), [m]);
  const nodes = useMemo<Dotted[]>(
    () => m.things.flatMap((t) => (spots.has(t.id) ? [{ id: t.id, type: "thing" as const, position: spots.get(t.id)!, data: { kind: t.kind, name: t.name, sub: t.sub, state: !pick ? "" : t.id === pick ? "on" : close.has(t.id) ? "near" : "far" } } as Dotted] : [])),
    [m, spots, pick, close]
  );
  const edges = useMemo<Edge[]>(
    () => m.ties.map((t) => ({ id: `${t.a}|${t.rel}|${t.b}`, source: t.a, target: t.b, type: "straight", className: pick ? (t.a === pick || t.b === pick ? "tie-on" : "tie-far") : undefined })),
    [m, pick]
  );
  return (
    <div className="flow memory memory-map">
      <div className="memory-kinds" role="group" aria-label="Show on the map">
        {have.map(([g, n]) => (
          <button key={g} aria-pressed={!hidden.includes(g)} onClick={() => ((moved.current = false), setHidden((h) => (h.includes(g) ? h.filter((x) => x !== g) : [...h, g])))}>
            {g} <small>{n}</small>
          </button>
        ))}
      </div>
      <ReactFlow onInit={setFlow} nodes={nodes} edges={edges} nodeTypes={NODES} onNodeClick={(_, n) => onPick(n.id)} onMoveStart={(e) => void (e && (moved.current = true))} nodeOrigin={[0.5, 0.5]} fitView fitViewOptions={{ maxZoom: 1.15, padding: 0.12 }} minZoom={0.15} colorMode={light ? "light" : "dark"} nodesConnectable={false} nodesDraggable={false} edgesFocusable={false} onlyRenderVisibleElements proOptions={{ hideAttribution: true }}>
        <Background color="var(--color-border-emphasized)" gap={24} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

function Ways({ list, onGone }: { list: Learned[]; onGone: () => void }) {
  const act = useAct();
  const ways = useRpc(() => client.call<{ on: boolean }>("memory.ways"));
  return (
    <>
      {ways.data && <Switch label="Look here when planning something like it" description="In tests this made jobs neither faster nor better, so it starts switched off" value={ways.data.on} changeAction={async (on) => void (await act(() => client.call("memory.ways", { on })).then(ways.reload))} />}
      <Rows items={list} id={(h) => h.id}>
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
    </>
  );
}

function Card({ id, onPick, onGone }: { id: string; onPick: (id: string) => void; onGone: () => void }) {
  const act = useAct();
  const r = useRpc(() => client.call<About | null>("fabric.about", { id }).then((about) => ({ id, about })), [id]);
  useEffect(() => {
    // Forgotten somewhere else while it was open.
    if (id && r.data?.id === id && !r.data.about) onPick("");
  }, [r.data]);
  const a = r.data?.about;
  if (r.err) return <Blank tone="bad" title="That didn't load" hint={r.err} />;
  if (!a || a.thing.id !== id) return <Waiting rows={2} />;
  const what = KIND[a.thing.kind][1];
  const meta = [a.thing.kind === "you" || a.thing.kind === "fact" ? "" : what, a.thing.data.when ?? "", a.thing.usedAt ? `last used ${when(a.thing.usedAt)}` : ""].filter(Boolean).join(", ");
  const person = a.thing.kind === "person" || a.thing.kind === "topic";
  return (
    <>
      {meta && <p className="hush memory-meta">{meta}</p>}
      <div className="stack wide-stack">
        {a.facts.length > 0 && (
          <Told facts={a.facts} onChanged={() => (r.reload(), onGone())} />
        )}
        {a.thing.note && (
          <div className="tips">
            {a.thing.kind === "chat" ? <MessageSquare size={14} aria-hidden /> : <Sparkles size={14} aria-hidden />}
            <ul>
              {a.thing.note.split("\n").map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            <Button label={a.thing.kind === "chat" ? "Forget this note" : "Forget these tips"} size="sm" variant="ghost" onClick={() => void act(() => client.call("fabric.setNote", { id, note: "" }), a.thing.kind === "chat" ? "Note forgotten" : "Tips forgotten").then(r.reload)}>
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
