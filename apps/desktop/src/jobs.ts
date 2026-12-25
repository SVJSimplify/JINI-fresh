import { useSyncExternalStore } from "react";
import { client, type Aside } from "./api";
import { targetOf, type Item } from "./chat";

export interface JobStep {
  id: string;
  text: string;
  who: string;
  why?: string;
  needs: string[];
  state: "todo" | "doing" | "done" | "failed" | "skipped";
  result?: string;
  replaced?: boolean;
  check?: boolean;
  /** The terminal in which it can be watched. */
  view?: string;
  startedAt?: number;
  endedAt?: number;
  tools: { key?: string; tool: string; title?: string; args?: unknown; status: string; note?: string; out?: string; startedAt?: number; ms?: number }[];
  asides?: Aside[];
}

/** What was done for one step of a job, in order. */
export function itemsOf(s: JobStep): Item[] {
  const tools = s.tools.filter((t) => !/^(Plan|Went ahead in [^:]*): /.test(t.title ?? "")).map((t, i): Item => ({ kind: "tool", id: t.key ?? `${s.id}${i}`, tool: t.tool, title: t.title, status: t.status, message: t.out ?? t.note, args: t.args, target: targetOf(t.args), startedAt: t.startedAt, ms: t.ms }));
  const said = (s.asides ?? []).map((a): Item => ({ kind: a.kind, id: a.id, text: a.text, ms: a.ms, startedAt: a.at }));
  return [...tools, ...said].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
}

export interface Job {
  no: number;
  id: string;
  sessionId?: string;
  goal: string;
  request: string;
  steps: JobStep[];
  state: "working" | "waiting" | "done" | "partly" | "failed" | "stopped";
  waits?: string;
  asks?: boolean;
  draft?: boolean;
  loose?: boolean;
  answer: string;
  evidence?: string;
  createdAt: number;
  updatedAt: number;
}

/** Work Jini does while the chat stays free. The core keeps the record; this mirrors it. */
let jobs: Job[] | null = null;
const subs = new Set<() => void>();
const put = (next: Job[] | null) => {
  jobs = next;
  subs.forEach((f) => f());
};

client.onStatus((s) => {
  if (s === "connected") void client.call<Job[]>("jobs.list").then(put, () => put([]));
  else if (s === "disconnected") put(null);
});
client.onEvent((e) => {
  if (e.type !== "job.updated") return;
  const j = e.job as Job;
  put([j, ...(jobs ?? []).filter((x) => x.id !== j.id)].sort((a, b) => b.no - a.no));
});

// A message can get lost, and then a task would look as if it never ended. So as long as one is open, the record is read again now and then.
if (typeof window !== "undefined")
  window.setInterval(() => {
    if (document.hidden || client.status !== "connected" || !jobs?.some((j) => j.state === "working" || j.state === "waiting")) return;
    const seen = jobs;
    void client.call<Job[]>("jobs.list").then(
      // What came in the meantime is newer.
      (now) => jobs === seen && put(now),
      () => undefined
    );
  }, 8000);

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const useJobs = (): Job[] | null => useSyncExternalStore(subscribe, () => jobs);

export const isOpen = (j: Job) => j.state === "working" || j.state === "waiting";
export const stopJob = (id: string) => client.call("jobs.stop", { id });
export const tellJob = (id: string, text: string) => client.call("jobs.tell", { id, text });

/** Real steps, without the last look at the whole. */
export const count = (j: Job) => {
  const real = j.steps.filter((s) => !s.check && !s.replaced);
  return { done: real.filter((s) => s.state === "done").length, all: real.length };
};

export const STEP_WORD: Record<JobStep["state"], string> = { todo: "To do", doing: "Doing it now", done: "Done", failed: "Didn't work", skipped: "Left out" };
export const stepWord = (s: JobStep) => (s.replaced ? "Didn't work, done another way" : STEP_WORD[s.state]);

export function jobWord(j: Job): string {
  if (j.draft) return "Waiting for your OK to start";
  if (j.state === "waiting") return j.asks ? "Has a question for you" : `Waiting: ${j.waits ?? ""}`;
  if (j.state === "working") return j.steps.length ? "Working on it" : "Making a plan";
  return { done: "Done", partly: "Partly done", failed: "Didn't work", stopped: "Stopped" }[j.state];
}

/** The plan map opens on the job it was asked for. */
let wanted = "";
export const wantJob = (id: string) => void (wanted = id);
export const wantedJob = () => wanted;
