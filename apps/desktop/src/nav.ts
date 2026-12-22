import { useSyncExternalStore } from "react";
import { Activity, AppWindow, Blocks, Bot, Brain, Globe, ListChecks, MessageSquare, Network, Plug, Settings, Smartphone, type LucideIcon } from "lucide-react";

export interface Place {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Other words people type for it in the command menu. */
  also: string[];
}

export const PLACES: Record<"work" | "reach" | "app", Place[]> = {
  work: [
    { id: "home", label: "Chat", icon: MessageSquare, also: ["home", "talk", "message"] },
    { id: "tasks", label: "Tasks", icon: ListChecks, also: ["goals", "reminders", "automations", "routines", "schedule"] },
    { id: "agents", label: "Agents", icon: Bot, also: ["employees", "helpers"] },
    { id: "memory", label: "Memory", icon: Brain, also: ["facts", "remember", "know", "people", "fabric"] },
    { id: "visual", label: "Plan map", icon: Network, also: ["visual", "mind map", "graph"] }
  ],
  reach: [
    { id: "integrations", label: "Plugins", icon: Plug, also: ["integrations", "mcp", "skills", "install"] },
    { id: "browser", label: "Browser", icon: Globe, also: ["chrome", "tabs", "extension bridge"] },
    { id: "desktop", label: "Desktop", icon: AppWindow, also: ["windows", "apps", "launch"] },
    { id: "devices", label: "Phone", icon: Smartphone, also: ["devices", "pair", "qr", "android"] },
    { id: "extensions", label: "My tabs", icon: Blocks, also: ["extensions", "generate", "custom"] }
  ],
  app: [
    { id: "activity", label: "Activity", icon: Activity, also: ["audit", "log", "history"] },
    { id: "settings", label: "Settings", icon: Settings, also: ["model", "api key", "permissions", "provider"] }
  ]
};

let at = "home";
const subs = new Set<() => void>();

export function go(id: string) {
  at = id;
  subs.forEach((f) => f());
}

export function usePlace(): string {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    () => at
  );
}
