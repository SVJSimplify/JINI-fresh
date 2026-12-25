import { isTauri } from "./hooks";

/** Calls to the desktop shell. In a browser they do nothing. */
export async function shell(cmd: "live_show" | "live_hide" | "live_focus" | "live_size" | "main_show", args?: Record<string, unknown>): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke(cmd, args);
}
export const LIVE_KEYS = "Ctrl Alt J";
