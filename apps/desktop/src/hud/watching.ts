import { useEffect, useRef, useSyncExternalStore } from "react";
import { isOpen, type Job } from "../jobs";
import { isMission, isTeam } from "./crew";

/** Which job is watched on the main screen, and which ones the person has put away. */
let now: string | null = null;
const away = new Set<string>();
const subs = new Set<() => void>();
const put = (id: string | null) => {
  if (id === now) return;
  now = id;
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

export const watch = (id: string): void => {
  away.delete(id);
  put(id);
};
export const putAway = (): void => {
  if (now) away.add(now);
  put(null);
};

/** Work for several shows itself. By voice, where nobody looks at a list of messages, so does everything with a plan. */
export const nextToWatch = (jobs: Job[], chat: string, talking: boolean): Job | undefined => jobs.find((j) => j.sessionId === chat && isOpen(j) && !away.has(j.id) && (isTeam(j) || (talking && isMission(j))));

export function useMission(jobs: Job[], chat: string, talking: boolean): Job | undefined {
  const id = useSyncExternalStore(subscribe, () => now);
  const next = nextToWatch(jobs, chat, talking)?.id;
  const job = jobs.find((j) => j.id === id);
  useEffect(() => {
    if (next && (!job || !isOpen(job))) put(next);
  }, [next, job && isOpen(job)]);
  // Another chat is another matter.
  const was = useRef(chat);
  useEffect(() => {
    if (was.current !== chat) put(null);
    was.current = chat;
  }, [chat]);
  return job;
}
