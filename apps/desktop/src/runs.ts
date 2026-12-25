import { useEffect, useState } from "react";
import { client } from "./api";
import { useCoreEvent, useOnline } from "./hooks";

/** One piece of work somebody does: an agent of the person's own, or another program such as Claude Code. */
export interface Run {
  id: string;
  who: string;
  name: string;
  task: string;
  folder?: string;
  /** The terminal in which it can be watched. */
  view?: string;
  plan?: { text: string; done: boolean; now?: boolean }[];
  byHand?: boolean;
  status: "running" | "done" | "failed" | "stopped";
  steps: { what: string; tool?: string; args?: unknown; status: string; note?: string; out?: string; startedAt?: number; ms?: number }[];
  result: string;
  startedAt: number;
  endedAt?: number;
}

/** Work the person started in Claude Code or Codex themselves. Jini only looks on. */
export interface Outside {
  id: string;
  who: string;
  name: string;
  task: string;
  folder: string;
  status: "working" | "waiting" | "done";
  now?: string;
  at: number;
}

export interface Board {
  working: Run[];
  outside: Outside[];
  recent: Run[];
  /** Conversations with other programs that can still be gone on with. */
  open?: { id: string; folder: string }[];
}

const NONE: Board = { working: [], outside: [], recent: [] };

/** Who is working on what. News about Jini's own runs comes at once, the rest is looked at every few seconds. */
export function useBoard(every = 4000): Board | null {
  const online = useOnline();
  const [b, setB] = useState<Board | null>(null);
  useEffect(() => {
    if (!online) return setB(null);
    let live = true;
    const look = () => !document.hidden && void client.call<Board>("agents.board").then((x) => live && setB(x), () => live && setB((o) => o ?? NONE));
    look();
    const timer = window.setInterval(look, every);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [online, every]);
  useCoreEvent((e) => {
    if (e.type !== "run.updated") return;
    const r = e.run as Run;
    setB((o) => {
      const x = o ?? NONE;
      const rest = x.working.filter((w) => w.id !== r.id);
      if (r.status === "running") return { ...x, working: [...rest, r].sort((p, q) => p.startedAt - q.startedAt) };
      return { ...x, working: rest, recent: [r, ...x.recent.filter((w) => w.id !== r.id)].slice(0, 12) };
    });
  });
  return b;
}

export const folderName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || p;
