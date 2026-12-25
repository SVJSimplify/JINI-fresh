import { useSyncExternalStore } from "react";
import { client, type Aside, type ChatMessage, type MessagePart, type SessionInfo, type StepEvent } from "./api";
import { plain } from "./hooks";

export interface ToolRun {
  id: string;
  tool: string;
  status: string;
  message?: string;
  target?: string;
  args?: unknown;
  /** Said by the worker itself, such as a coding agent. */
  title?: string;
  startedAt?: number;
  ms?: number;
}

/** One line in the list of what Jini did: a step, a thought, or something it said on the way. */
export type Item = ({ kind: "tool" } & ToolRun) | { kind: "think" | "say"; id: string; text: string; ms?: number; startedAt?: number };

/** What running commands have printed so far, by the id of their step. */
const printed = new Map<string, string>();
export const outputOf = (id: string) => printed.get(id) ?? "";

/** A file the person put into the chat. `id` is there once the core has it. */
export interface FileRef {
  id: string;
  name: string;
  kind: "text" | "image" | "other";
  size: number;
}

export interface Line {
  id: string;
  role: "you" | "jini" | "note";
  text: string;
  items: Item[];
  files?: FileRef[];
  at?: number;
}

/** A reply being written. It belongs to one chat, wherever the person has gone since. */
export interface Live {
  text: string;
  items: Item[];
  startedAt: number;
}

export interface Todo {
  text: string;
  status: "pending" | "in_progress" | "completed";
}

export interface Chat {
  lines: Line[];
  live?: Live;
  /** Typed while Jini was working. Sent when the current reply ends. */
  queued?: string;
  queuedFiles?: FileRef[];
  todos: Todo[];
  /** Messages up to this one reach the model as a summary. */
  foldedUpTo?: string;
  loaded: boolean;
}

export type Mode = "act" | "plan";

interface State {
  current: string;
  sessions: SessionInfo[];
  chats: Record<string, Chat>;
  mode: Mode;
  /** null until the core has said whether a model is set up. */
  hasModel: boolean | null;
}

const EMPTY: Chat = { lines: [], todos: [], loaded: false };

let state: State = { current: "", sessions: [], chats: {}, mode: "act", hasModel: null };
const subs = new Set<() => void>();
let nid = 1;

function set(p: Partial<State>) {
  state = { ...state, ...p };
  subs.forEach((f) => f());
}

const chat = (id: string): Chat => state.chats[id] ?? EMPTY;

function patch(id: string, p: Partial<Chat> | ((c: Chat) => Partial<Chat>)) {
  const c = chat(id);
  set({ chats: { ...state.chats, [id]: { ...c, ...(typeof p === "function" ? p(c) : p) } } });
}

/** The part of a tool's input worth showing next to its name. */
export function targetOf(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const a = args as Record<string, unknown>;
  for (const k of ["query", "app", "url", "keys", "text", "name", "task", "title", "path", "command"]) {
    const v = a[k];
    if (typeof v === "string" && v.trim()) return v.length > 80 ? `${v.slice(0, 80)}...` : v;
  }
  return undefined;
}

function toLines(msgs: ChatMessage[]): Line[] {
  return msgs.map((m) => ({
    id: m.id,
    role: m.role === "user" ? "you" : "jini",
    at: m.createdAt,
    text: m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n"),
    items: toItems(m.parts),
    files: m.parts.flatMap((p) => (p.type === "file" ? [p] : []))
  }));
}

const toItems = (parts: MessagePart[]): Item[] =>
  parts.flatMap((p): Item[] =>
    p.type === "tool" ? [{ kind: "tool", id: p.callId, tool: p.tool, status: p.status, message: p.message, target: targetOf(p.args), args: p.args, startedAt: p.startedAt, ms: p.ms }] : p.type === "aside" ? [{ kind: p.kind, id: p.id, text: p.text, ms: p.ms, startedAt: p.at }] : []
  );

const run = (s: StepEvent): Item => ({
  kind: "tool",
  id: s.callId ?? s.id,
  tool: s.title,
  status: s.status === "running" ? "running" : (s.outcome ?? (s.status === "done" ? "ok" : s.status)),
  message: s.result ?? s.error,
  target: targetOf(s.action?.params),
  args: s.action?.params,
  startedAt: s.startedAt,
  ms: s.ms
});

async function refresh() {
  const r = await client.sessions();
  set({ sessions: r.sessions, current: state.current || r.current });
  return r;
}

/** Read a chat back from the core, which is the record of what was really said and done. */
async function reload(id: string, p: Partial<Chat> = {}) {
  const [{ messages, foldedUpTo }, todos] = await Promise.all([client.session(id), client.call<Todo[]>("todos.get", { sessionId: id }).catch(() => [])]);
  patch(id, { lines: toLines(messages), foldedUpTo, todos, loaded: true, ...p });
}

async function settle(id: string) {
  if (!state.chats[id]) return;
  await reload(id, { live: undefined }).catch(() => patch(id, { live: undefined }));
  if (id === state.current && !document.hidden) await client.call("sessions.seen", { id }).catch(() => undefined);
  void refresh().catch(() => undefined);
  const { queued: next, queuedFiles } = chat(id);
  if (next && !chat(id).live) {
    patch(id, { queued: undefined, queuedFiles: undefined });
    void send(next, id, queuedFiles);
  }
}

export const hasModel = () => state.hasModel;

let listSoon = 0;
client.onEvent((e) => {
  const topics = e.type === "changed" ? ((e.topics as string[] | undefined) ?? []) : [];
  if (e.type === "world.changed" || topics.includes("settings")) void checkModel();
  // Renamed, deleted or started somewhere else, for example on the phone.
  if (topics.includes("chats") || LIVELY.has(e.type)) {
    window.clearTimeout(listSoon);
    listSoon = window.setTimeout(() => void refresh().catch(() => undefined), 300);
  }
  // "Open #toki" and the like.
  if (e.type === "chat.go") void open(String(e.sessionId)).catch(() => undefined);
});
/** Whatever can change who works, who waits and what is new. */
const LIVELY = new Set(["turn.started", "turn.finished", "job.updated", "permission.requested", "permission.decided", "session.updated"]);

export async function checkModel() {
  const k = await client.providerKinds().catch(() => null);
  if (k) set({ hasModel: k.active !== null });
}

/** Called on every connect: catches up with anything that happened while this window was away. */
async function boot() {
  const r = await refresh();
  const id = r.sessions.some((s) => s.id === state.current) ? state.current : r.current;
  set({ current: id });
  void checkModel();
  void client.call<{ mode: Mode }>("agent.engine.get").then((e) => set({ mode: e.mode }), () => undefined);
  await reload(id, { live: undefined });
  for (const t of await client.activeTurns()) {
    if (t.sessionId !== id) await reload(t.sessionId).catch(() => undefined);
    patch(t.sessionId, { live: { text: t.reply, items: t.parts ? toItems(t.parts) : t.steps.map(run), startedAt: t.startedAt } });
  }
}

client.onStatus((s) => {
  if (s === "connected") void boot().catch(() => undefined);
  // The core is gone, and so is whatever it was doing.
  else if (s === "disconnected") for (const id of Object.keys(state.chats)) if (chat(id).live) patch(id, { live: undefined });
});

client.onEvent((e) => {
  const id = typeof e.sessionId === "string" ? e.sessionId : "";
  if (e.type === "turn.started" && id && state.chats[id]) {
    // The chat takes its name from the first message.
    void refresh().catch(() => undefined);
    if (!chat(id).live) void reload(id, { live: { text: "", items: [], startedAt: Date.now() } });
  } else if (e.type === "message.delta" && chat(id).live) {
    patch(id, (c) => ({ live: { ...c.live!, text: c.live!.text + String(e.text ?? "") } }));
  } else if ((e.type === "step.started" || e.type === "step.finished") && e.step) {
    const s = run(e.step as StepEvent);
    // Without a model the core works by rules and names no chat; that work is always the open one.
    const to = id || (state.hasModel === false ? state.current : "");
    if (!chat(to).live) return;
    patch(to, (c) => ({ live: { ...c.live!, items: upsert(c.live!.items, s) } }));
  } else if (e.type === "aside" && chat(id).live) {
    const a = e.aside as Aside;
    // What it said before a step moves from the answer to the list of steps.
    patch(id, (c) => ({ live: { ...c.live!, ...(a.kind === "say" ? { text: "" } : {}), items: upsert(c.live!.items, { kind: a.kind, id: a.id, text: a.text, ms: a.ms, startedAt: a.at }) } }));
  } else if (e.type === "step.output") {
    const at = String(e.callId);
    printed.set(at, (outputOf(at) + String(e.text ?? "")).slice(-20000));
    if (printed.size > 60) printed.delete(printed.keys().next().value!);
    set({});
  } else if (e.type === "turn.finished" && id) void settle(id);
  else if (e.type === "session.updated" && id && state.chats[id] && !chat(id).live) {
    void reload(id).catch(() => undefined);
    if (id === state.current && !document.hidden) void client.call("sessions.seen", { id }).catch(() => undefined);
  }
  else if (e.type === "todos.updated" && state.chats[id]) patch(id, { todos: e.todos as Todo[] });
});

export async function send(text: string, id = state.current, files: FileRef[] = []) {
  const q = text.trim() || (files.length ? `Have a look at ${files.map((f) => f.name).join(", ")}` : "");
  if (!q || !id) return;
  if (chat(id).live) {
    // A plain yes or no while Jini waits for an OK is the answer to that, not the next message.
    if (q.length < 30 && !files.length) {
      const r = await client.call<{ answer: string | null }>("approvals.say", { text: q }).catch(() => null);
      if (r?.answer === "yes" || r?.answer === "no") return;
    }
    if (!chat(id).live) return send(text, id, files);
    patch(id, (c) => ({ queued: c.queued ? `${c.queued}\n${q}` : q, queuedFiles: [...(c.queuedFiles ?? []), ...files] }));
    return;
  }
  patch(id, (c) => ({ lines: [...c.lines, { id: `local${nid++}`, role: "you", text: q, items: [], files, at: Date.now() }], live: { text: "", items: [], startedAt: Date.now() } }));
  try {
    await client.handle(q, id, files.map((f) => f.id));
    await settle(id);
  } catch (e) {
    patch(id, (c) => ({ live: undefined, lines: [...c.lines, { id: `local${nid++}`, role: "note", text: plain(e), items: [] }] }));
  }
}

export async function stop(id = state.current) {
  patch(id, { queued: undefined, queuedFiles: undefined });
  await client.cancelTurn(id);
}

export const unqueue = (id = state.current) => patch(id, { queued: undefined, queuedFiles: undefined });

export async function open(id: string) {
  set({ current: id });
  const r = await client.openSession(id);
  patch(id, (c) => ({ lines: c.live ? c.lines : toLines(r.messages), foldedUpTo: r.foldedUpTo, loaded: true }));
  void client.call<Todo[]>("todos.get", { sessionId: id }).then((todos) => patch(id, { todos }), () => undefined);
}

/** What is written but not sent yet, for each chat. */
const drafts = new Map<string, string>();
export const draft = (id: string) => drafts.get(id) ?? "";
export const setDraft = (id: string, text: string) => void (text ? drafts.set(id, text) : drafts.delete(id));

/** Puts words into the message box of the open chat, to change and send. */
export function write(text: string) {
  const id = state.current;
  setDraft(id, text);
  window.dispatchEvent(new CustomEvent("compose", { detail: { id, text } }));
}

/** Files wait next to the message, for each chat. */
const waiting = new Map<string, FileRef[]>();
export const filesFor = (id: string) => waiting.get(id) ?? [];
export const setFiles = (id: string, f: FileRef[]) => void (f.length ? waiting.set(id, f) : waiting.delete(id));


/** The one chat for everything. */
export async function main() {
  const m = state.sessions.find((s) => s.kind === "main");
  if (m && m.id !== state.current) await open(m.id);
}

export async function makeChannel(p: { name: string; purpose?: string; folder?: string }) {
  const s = await client.call<SessionInfo>("channels.make", p);
  await refresh();
  await open(s.id);
}
export async function changeChannel(id: string, p: { name?: string; purpose?: string; folder?: string }) {
  await client.call("channels.change", { id, ...p });
  await refresh();
}
/** Between the channels and the older chats. */
export async function move(id: string, to: "channel" | "chat") {
  await client.call("channels.move", { id, to });
  await refresh();
}

export async function rename(id: string, title: string) {
  await client.renameSession(id, title);
  await refresh();
}

export async function remove(id: string) {
  await client.deleteSession(id);
  const { [id]: _gone, ...chats } = state.chats;
  const sessions = state.sessions.filter((s) => s.id !== id);
  set({ chats, sessions });
  if (state.current !== id) return;
  const next = sessions.find((s) => s.kind === "main");
  if (next) await open(next.id);
}

export async function setMode(mode: Mode) {
  const before = state.mode;
  set({ mode });
  await client.call("agent.engine.set", { mode }).catch((e) => {
    set({ mode: before });
    throw e;
  });
}

const upsert = (items: Item[], s: Item): Item[] => (items.some((x) => x.id === s.id) ? items.map((x) => (x.id === s.id ? ({ ...x, ...s } as Item) : x)) : [...items, s]);

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export function useChats(): State & { chat: Chat } {
  const s = useSyncExternalStore(subscribe, () => state);
  return { ...s, chat: s.chats[s.current] ?? EMPTY };
}
