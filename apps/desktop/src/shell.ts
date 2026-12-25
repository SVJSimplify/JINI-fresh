import { isTauri } from "./hooks";

/** Calls to the desktop shell. In a browser they do nothing. */
export async function shell(cmd: "live_show" | "live_hide" | "live_focus" | "live_size" | "main_show" | "keep_running" | "start_with_windows", args?: Record<string, unknown>): Promise<unknown> {
  if (!isTauri()) return undefined;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke(cmd, args);
}
export const LIVE_KEYS = "Ctrl Alt J";
