import { useCallback, useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauri } from "./hooks";

export type UpdateState = { kind: "idle" } | { kind: "ready"; version: string } | { kind: "waiting"; version: string } | { kind: "installing"; version: string } | { kind: "error"; version: string; message: string };

const EVERY_MS = 4 * 3600_000;

/**
 * Looks for a new Jini at the start and every few hours and fetches it quietly. Putting it in takes
 * a restart, so that waits for one tap, and for any work that is still running.
 */
export function useUpdater(busy: boolean): { state: UpdateState; restart: () => void } {
  const [state, setState] = useState<UpdateState>({ kind: "idle" });
  const got = useRef<Update | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let live = true;
    const look = async () => {
      if (got.current) return;
      try {
        const found = await check();
        if (!found || !live) return;
        await found.download();
        if (!live) return;
        got.current = found;
        setState({ kind: "ready", version: found.version });
      } catch (e) {
        // Being offline is normal. The next look is in a few hours.
        console.warn(`Update check failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    const first = window.setTimeout(() => void look(), 8000);
    const again = window.setInterval(() => void look(), EVERY_MS);
    return () => {
      live = false;
      window.clearTimeout(first);
      window.clearInterval(again);
    };
  }, []);

  const install = useCallback(async () => {
    const u = got.current;
    if (!u) return;
    setState({ kind: "installing", version: u.version });
    try {
      await u.install();
      await relaunch();
    } catch (e) {
      setState({ kind: "error", version: u.version, message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    if (state.kind === "waiting" && !busy) void install();
  }, [state.kind, busy, install]);

  const restart = useCallback(() => (busy ? setState({ kind: "waiting", version: got.current?.version ?? "" }) : void install()), [busy, install]);
  return { state, restart };
}
