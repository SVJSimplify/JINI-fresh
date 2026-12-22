import { useCallback, useEffect, useState } from "react";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauri } from "./hooks";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "available"; version: string; notes: string }
  | { kind: "downloading"; version: string; percent: number | null }
  | { kind: "installing"; version: string }
  | { kind: "error"; message: string };

export interface UpdaterApi {
  state: UpdateState;
  install: () => void;
  dismiss: () => void;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function useUpdater(): UpdaterApi {
  const [state, setState] = useState<UpdateState>({ kind: "idle" });
  const [pending, setPending] = useState<Update | null>(null);

  const runCheck = useCallback(async (): Promise<void> => {
    if (!isTauri()) return;
    try {
      const found = await check();
      if (found) {
        setPending(found);
        setState({ kind: "available", version: found.version, notes: found.body ?? "" });
      }
    } catch (e) {
      // Being offline at launch is normal and not worth a banner. Install errors are shown.
      console.warn(`Update check failed: ${errText(e)}`);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => void runCheck(), 5000);
    return () => window.clearTimeout(t);
  }, [runCheck]);

  const install = useCallback((): void => {
    if (!pending) {
      setState({ kind: "error", message: "Update failed: no update is pending, check again" });
      return;
    }
    const version = pending.version;
    let total: number | null = null;
    let received = 0;
    setState({ kind: "downloading", version, percent: null });
    pending
      .downloadAndInstall((ev: DownloadEvent) => {
        if (ev.event === "Started") {
          total = ev.data.contentLength ?? null;
        } else if (ev.event === "Progress") {
          received += ev.data.chunkLength;
          const percent = total && total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null;
          setState({ kind: "downloading", version, percent });
        } else {
          setState({ kind: "installing", version });
        }
      })
      .then(() => relaunch())
      .catch((e: unknown) => setState({ kind: "error", message: `Update failed: ${errText(e)}` }));
  }, [pending]);

  const dismiss = useCallback((): void => setState({ kind: "idle" }), []);

  return { state, install, dismiss };
}
