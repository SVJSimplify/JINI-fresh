import { isTauri } from "./hooks";

/** A system notification, only when the person is not already looking at Jini. */
export async function notify(title: string, body: string): Promise<void> {
  if (document.hasFocus()) return;
  try {
    if (isTauri()) {
      const n = await import("@tauri-apps/plugin-notification");
      if (!(await n.isPermissionGranted()) && (await n.requestPermission()) !== "granted") return;
      n.sendNotification({ title, body: body.slice(0, 240) });
      const { getCurrentWindow, UserAttentionType } = await import("@tauri-apps/api/window");
      await getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
    } else if ("Notification" in window && Notification.permission === "granted") new Notification(title, { body: body.slice(0, 240) });
  } catch (e) {
    console.warn("notification not shown", e);
  }
}
