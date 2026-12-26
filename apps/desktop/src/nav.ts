import { useSyncExternalStore } from "react";
import { AppWindow, Blocks, Bot, Box, Brain, Earth, Globe, ListChecks, MessageSquare, Network, Palette, Plug, ScrollText, Settings, SlidersHorizontal, Smartphone, Sparkles, SquareTerminal, Stethoscope, type LucideIcon } from "lucide-react";

export interface Place {
  id: string;
  label: string;
  icon: LucideIcon;
  /** One line on what it is for, where there is room. */
  about?: string;
  /** Other words people type for it in the command menu. */
  also: string[];
}

/** The screens for every day, Settings, and the rest behind it. */
export const EVERYDAY: Place[] = [
  { id: "home", label: "Chat", icon: MessageSquare, also: ["home", "talk", "message"] },
  { id: "agents", label: "Agents", icon: Bot, also: ["employees", "helpers", "claude code", "codex", "opencode"] },
  { id: "globe", label: "Globe", icon: Earth, about: "The world right now: flights, satellites, storms, your people and trips", also: ["world", "earth", "map", "flights", "planes", "satellites", "sky", "stars", "earthquakes", "ships"] },
  { id: "workshop", label: "Workshop", icon: Box, about: "Things in 3D, built for you, to turn and take apart", also: ["3d", "hologram", "model", "build", "hands", "webcam"] },
  { id: "terminal", label: "Terminal", icon: SquareTerminal, about: "One terminal for you and Jini", also: ["shell", "powershell", "console", "command", "bash"] },
  { id: "memory", label: "Memory", icon: Brain, also: ["facts", "remember", "know", "people", "learned", "fabric"] },
  { id: "reach", label: "What Jini can use", icon: Plug, also: ["connect", "plugins", "apps", "integrations", "browser", "sign in"] }
];
export const SETTINGS: Place = { id: "settings", label: "Settings", icon: Settings, also: ["model", "api key", "permissions", "name"] };

export const YOURS: Place = { id: "yours", label: "Make it yours", icon: Palette, about: "Colours, gradients, the first screen, your own buttons and how Jini talks", also: ["theme", "colour", "color", "gradient", "customize", "appearance", "font", "sidebar", "dark", "light"] };

export const LOOK_BACK: Place[] = [
  { id: "activity", label: "What Jini did", icon: ScrollText, about: "Every action with the reason, and what can be put back", also: ["activity", "audit", "log", "history", "undo"] },
  { id: "tasks", label: "Reminders and routines", icon: ListChecks, about: "What runs by itself, and what you can run again", also: ["tasks", "goals", "automations", "schedule"] },
  { id: "visual", label: "Plan map", icon: Network, about: "How a bigger job is put together", also: ["visual", "mind map", "graph", "jobs"] },
  { id: "check", label: "Check Jini", icon: Stethoscope, about: "Tries every part on this PC, and writes a report to copy", also: ["test", "self test", "diagnose", "report", "broken", "health"] },
  { id: "devices", label: "Phone", icon: Smartphone, about: "Talk to Jini from your Android phone", also: ["devices", "pair", "qr", "android"] }
];
export const ADVANCED: Place = { id: "advanced", label: "Advanced", icon: SlidersHorizontal, about: "Your own model address, rules, keys and the engine", also: ["engine", "token", "rules", "search key", "custom model"] };
export const DEEPER: Place[] = [
  { id: "integrations", label: "Plugins and servers", icon: Sparkles, about: "Add them by address, from GitHub or by command", also: ["mcp", "skills", "install"] },
  { id: "browser", label: "Browser extension", icon: Globe, about: "Lets Jini work in the tabs you have open", also: ["chrome", "tabs", "bridge"] },
  { id: "desktop", label: "Apps and windows", icon: AppWindow, about: "What is open, and what Jini found on this PC", also: ["desktop", "launch"] },
  { id: "extensions", label: "My tabs", icon: Blocks, about: "Small screens Jini made for you", also: ["extensions", "generate", "custom"] }
];
export const ALL: Place[] = [...EVERYDAY, YOURS, SETTINGS, ...LOOK_BACK, ADVANCED, ...DEEPER];

/** The screen one step up, for the way back. What was opened from the chat leads back to the chat. */
export const above = (id: string): Place | undefined => (id === at && from === "home" && LOOK_BACK.some((p) => p.id === id) ? EVERYDAY[0] : LOOK_BACK.some((p) => p.id === id) || id === ADVANCED.id || id === YOURS.id ? SETTINGS : DEEPER.some((p) => p.id === id) || id.startsWith("ext:") ? ADVANCED : undefined);

/** Where a screen lies: further in, back out, or up and down the sidebar. Pages slide in from there. */
const ORDER = () => ["home", ...ALL.map((p) => p.id).filter((x) => x !== "home")];
function way(to: string): string {
  if (above(to)?.id === at) return "in";
  if (above(at)?.id === to) return "out";
  return ORDER().indexOf(to) >= ORDER().indexOf(at) ? "down" : "up";
}

let at = "home";
let from = "";
const subs = new Set<() => void>();

export function go(id: string) {
  if (id !== at) {
    document.documentElement.dataset.way = way(id);
    from = at;
  }
  at = id;
  subs.forEach((f) => f());
}

export const here = (): string => at;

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
