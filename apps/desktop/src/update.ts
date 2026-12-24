import { useCallback, useEffect, useSyncExternalStore } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauri } from "./hooks";

/**
 * Looks for a new Jini at the start and every hour, and fetches it quietly. Putting it in takes a restart, so that
 * waits for one tap, and for any work that is still running. Settings shows what it found, and what went wrong.
 */
export type UpdateState =
  | { kind: "idle" }
  | { kind: "looking" }
  | { kind: "fetching"; version: string; part?: number }
  | { kind: "ready" | "waiting" | "installing"; version: string }
  /** `version` is there when a new one was found and could not be put in. */
  | { kind: "error"; version?: string; message: string };

const EVERY_MS = 3600_000;

interface Updates {
  state: UpdateState;
  /** The one that runs now. */
  version?: string;
  /** When it was last sure about being the newest. */
  lookedAt?: number;
}
let now: Updates = { state: { kind: "idle" } };
let got: Update | undefined;
let busy = false;
let begun = false;
const subs = new Set<() => void>();
const set = (p: Partial<Updates>) => {
  now = { ...now, ...p };
  subs.forEach((f) => f());
};

/** What a failed look means for a person. */
export function whyNoUpdate(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/404|valid release json|not found/i.test(m)) return "No updates have been published for this version yet";
  if (/signature/i.test(m)) return "The download was not signed by Jini, so it was thrown away";
  if (/network|dns|connect|timed? ?out|sending request|offline|resolve/i.test(m)) return "The internet or GitHub could not be reached";
  return m;
}

export async function lookForUpdate(): Promise<void> {
  if (!isTauri() || got || now.state.kind === "looking" || now.state.kind === "fetching") return;
  set({ state: { kind: "looking" } });
  try {
    const found = await check();
    if (!found) return set({ state: { kind: "idle" }, lookedAt: Date.now() });
    let size = 0;
    let have = 0;
    let shown = 0;
    set({ state: { kind: "fetching", version: found.version } });
    await found.download((e) => {
      if (e.event === "Started") size = e.data.contentLength ?? 0;
      if (e.event !== "Progress") return;
      have += e.data.chunkLength;
      const part = size ? have / size : 0;
      if (part - shown > 0.02) set({ state: { kind: "fetching", version: found.version, part: (shown = part) } });
    });
    got = found;
    set({ state: { kind: "ready", version: found.version }, lookedAt: Date.now() });
  } catch (e) {
    console.warn(`Update check failed: ${e instanceof Error ? e.message : String(e)}`);
    set({ state: { kind: "error", message: whyNoUpdate(e) } });
  }
}

async function install(): Promise<void> {
  if (!got) return;
  const { version } = got;
  set({ state: { kind: "installing", version } });
  try {
    await got.install();
    await relaunch();
  } catch (e) {
    set({ state: { kind: "error", version, message: e instanceof Error ? e.message : String(e) } });
  }
}
/** Now, or as soon as nothing is running any more. */
export const restartToUpdate = (): void => {
  if (!got) return;
  if (busy) set({ state: { kind: "waiting", version: got.version } });
  else void install();
};

export const useUpdates = (): Updates => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => now);

/** Once, in the part of the window that is always there. */
export function useUpdater(working: boolean): { state: UpdateState; restart: () => void } {
  const { state } = useUpdates();
  busy = working;
  useEffect(() => {
    if (!isTauri() || begun) return;
    begun = true;
    void getVersion().then((version) => set({ version }));
    window.setTimeout(() => void lookForUpdate(), 8000);
    window.setInterval(() => void lookForUpdate(), EVERY_MS);
  }, []);
  useEffect(() => {
    if (state.kind === "waiting" && !working) void install();
  }, [state.kind, working]);
  return { state, restart: useCallback(restartToUpdate, []) };
}
