import type { ToolRun } from "./chat";

/** What a tool does, in words: while it runs, and once it has. */
const DOING: Record<string, [string, string]> = {
  open_url: ["Opening", "Opened"],
  open_search: ["Searching", "Searched"],
  open_app: ["Opening", "Opened"],
  find_app: ["Looking for the app", "Looked for the app"],
  note_app: ["Noting a tip for", "Noted a tip for"],
  play_video: ["Finding on YouTube", "Found on YouTube"],
  take_photo: ["Taking a photo", "Took a photo"],
  forget: ["Forgetting", "Forgot"],
  web_search: ["Searching the web for", "Searched the web for"],
  read_webpage: ["Reading", "Read"],
  browser_tabs: ["Looking at your tabs", "Looked at your tabs"],
  browser_read: ["Reading the page", "Read the page"],
  browser_click: ["Clicking", "Clicked"],
  browser_type: ["Typing", "Typed"],
  list_windows: ["Looking at your windows", "Looked at your windows"],
  look_at_app: ["Looking at", "Looked at"],
  use_app: ["Working in", "Worked in"],
  schedule_task: ["Scheduling", "Scheduled"],
  remember: ["Making a note", "Made a note"],
  recall: ["Checking what I know", "Checked what I know"],
  todo_write: ["Writing the plan", "Wrote the plan"],
  create_agent: ["Creating agent", "Created agent"],
  delegate: ["Handing over", "Handed over"],
  save_routine: ["Saving routine", "Saved routine"],
  skill: ["Learning the steps for", "Learned the steps for"]
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function toolWords(tool: string, running = false): string {
  const w = DOING[tool];
  return w ? w[running ? 0 : 1] : cap(tool.replace(/^mcp_/, "").replace(/[._]/g, " "));
}

/** Past tense only for what really happened. */
export const stepWords = (r: ToolRun) => toolWords(r.tool, r.status !== "ok");

/** The core adds a tool's raw input to its description for the log. People get the sentence. */
export const sentence = (s: string) => cap(s.replace(/\s*\{[\s\S]*\}(?=\s*(\(|$))/, "").trim());

const clock = (h: number, m: number) => new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (d: number) => new Date(2000, 0, 2 + d).toLocaleDateString([], { weekday: "long" });

/** A schedule in words, in the person's own clock format. Undefined when it is not one. */
export function scheduleWords(v: unknown): string | undefined {
  if (!v || typeof v !== "object") return undefined;
  const s = v as { kind?: string; hour?: number; minute?: number; days?: number[]; ms?: number; minutes?: number; at?: number; in_minutes?: number };
  const at = s.hour === undefined ? "" : ` at ${clock(s.hour, s.minute ?? 0)}`;
  if (s.kind === "daily") return `Every day${at}`;
  if (s.kind === "weekly" && s.days) return `Every ${s.days.join() === "1,2,3,4,5" ? "weekday" : s.days.map(day).join(", ")}${at}`;
  if (s.kind === "once") return `Once, ${new Date(s.at ?? Date.now() + (s.in_minutes ?? 0) * 60000).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`;
  const min = s.kind === "every" ? s.minutes : s.kind === "interval" && s.ms ? s.ms / 60000 : undefined;
  if (min === undefined) return undefined;
  const [n, unit] = min % 1440 === 0 ? [min / 1440, "day"] : min % 60 === 0 ? [min / 60, "hour"] : min >= 1 ? [Math.round(min), "minute"] : [Math.round(min * 60), "second"];
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
}
