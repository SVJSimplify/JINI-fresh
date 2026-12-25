import { itemsOf, type Job, type JobStep } from "../jobs";
import type { ToolRun } from "../chat";
import { stepWords } from "../words";

/** One worker of a job, with everything it has to do in it. */
export interface Hand {
  name: string;
  steps: JobStep[];
  /** What it is doing, did last, or does next. */
  step: JobStep;
  state: "waits" | "works" | "done" | "failed";
  /** One line about right now. */
  line: string;
  /** The terminal in which it can be watched. */
  view?: string;
}

const flat = (s: string) => s.replace(/[*_`#>|]+/g, "").replace(/\s+/g, " ").trim();

/** Everybody who has a part in it, in the order their parts were planned. The last look at the whole is Jini's own. */
export function crewOf(job: Job): Hand[] {
  const by = new Map<string, JobStep[]>();
  for (const s of job.steps) if (!s.replaced && !s.check) by.set(s.who, [...(by.get(s.who) ?? []), s]);
  return [...by].map(([name, steps]) => {
    const now = steps.find((s) => s.state === "doing");
    const next = steps.find((s) => s.state === "todo");
    const last = steps.filter((s) => s.state !== "todo").at(-1);
    const step = now ?? next ?? last ?? steps[0]!;
    const state = now ? "works" : next ? "waits" : steps.every((s) => s.state === "done") ? "done" : "failed";
    return { name, steps, step, state, line: lineOf(job, step, state), view: step.view ?? steps.filter((s) => s.view).at(-1)?.view };
  });
}

function lineOf(job: Job, step: JobStep, state: Hand["state"]): string {
  if (state === "works") {
    const items = itemsOf(step);
    const tool = items.filter((i) => i.kind === "tool").at(-1) as ToolRun | undefined;
    const said = items.filter((i) => i.kind !== "tool").at(-1);
    if (tool && (tool.status === "running" || !said)) return tool.title ?? [stepWords(tool), tool.target].filter(Boolean).join(" ");
    return flat(said && "text" in said ? said.text : "").slice(-160) || "Getting started";
  }
  if (state === "waits") {
    const on = [...new Set(step.needs.map((n) => job.steps.find((s) => s.id === n)).filter((s) => s && s.state !== "done" && s.state !== "skipped").map((s) => s!.who))].filter((w) => w !== step.who);
    return on.length ? `Waits for ${on.join(" and ")}` : "Comes next";
  }
  return flat(step.result ?? "").slice(0, 200) || (state === "done" ? "Done" : "Left out");
}

/** Real work for more than one, or at least more than one thing to do. */
export const isMission = (j: Job): boolean => !j.loose && !j.draft && j.steps.filter((s) => !s.check).length > 1;
export const isTeam = (j: Job): boolean => isMission(j) && new Set(j.steps.map((s) => s.who)).size > 1;

export const clockOf = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}` : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
