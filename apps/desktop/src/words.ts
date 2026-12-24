import type { ToolRun } from "./chat";

/** What a tool does, in words: while it runs, and once it has. */
const DOING: Record<string, [now: string, done: string, base: string]> = {
  build_3d: ["Building in the workshop", "Built in the workshop", "build in the workshop"],
  change_3d: ["Changing the model", "Changed the model", "change the model"],
  show_3d: ["Going to the workshop", "Showed it in the workshop", "show it in the workshop"],
  sculpt_3d: ["Tripo is sculpting", "Tripo sculpted", "have Tripo sculpt"],
  terminal: ["Working in the terminal", "Worked in the terminal", "work in the terminal"],
  edit_file: ["Editing", "Edited", "edit"],
  search_files: ["Searching your files for", "Searched your files for", "search your files for"],
  look_at_picture: ["Looking at", "Looked at", "look at"],
  screenshot: ["Looking at the screen", "Looked at the screen", "look at the screen"],
  pc_control: ["Changing something on the PC", "Changed something on the PC", "change something on the PC"],
  clipboard: ["Using the clipboard", "Used the clipboard", "use the clipboard"],
  open_url: ["Opening", "Opened", "open"],
  open_search: ["Searching for", "Searched for", "search for"],
  open_app: ["Opening", "Opened", "open"],
  play_video: ["Playing", "Looked up on YouTube", "play"],
  find_app: ["Looking for the app", "Looked for the app", "find the app"],
  note_app: ["Noting a tip for", "Noted a tip for", "note a tip for"],
  take_photo: ["Taking a photo", "Took a photo", "take a photo"],
  web_search: ["Searching the web for", "Searched the web for", "search the web for"],
  read_webpage: ["Reading", "Read", "read"],
  result_query: ["Reading on", "Read on", "read on"],
  browser_tabs: ["Looking at your tabs", "Looked at your tabs", "look at your tabs"],
  browser_read: ["Reading the page", "Read the page", "read the page"],
  browser_click: ["Clicking", "Clicked", "click"],
  browser_type: ["Typing", "Typed", "type"],
  list_windows: ["Looking at your windows", "Looked at your windows", "look at your windows"],
  look_at_app: ["Looking at", "Looked at", "look at"],
  use_app: ["Working in", "Worked in", "work in"],
  use_browser: ["Working in your browser", "Worked in your browser", "work in your browser"],
  switch_app: ["Switching to", "Switched to", "switch to"],
  run_command: ["Running", "Ran", "run"],
  command_output: ["Reading what it prints", "Read what it printed", "read what it printed"],
  web_open: ["Opening in the background", "Opened in the background", "open in the background"],
  web_use: ["Working on the page", "Worked on the page", "work on the page"],
  web_sign_in: ["Waiting for you to sign in", "You signed in", "sign in"],
  save_file: ["Writing", "Wrote", "write"],
  read_file: ["Reading", "Read", "read"],
  connect: ["Connecting", "Connected", "connect"],
  background_job: ["Starting work in the background", "Started work in the background", "start work in the background"],
  undo: ["Undoing", "Undid", "undo"],
  schedule_task: ["Scheduling", "Scheduled", "schedule"],
  remember: ["Making a note", "Made a note", "make a note"],
  recall: ["Checking what I know about", "Checked what I know about", "check what I know about"],
  forget: ["Forgetting", "Forgot", "forget"],
  todo_write: ["Writing the plan", "Wrote the plan", "write the plan"],
  create_agent: ["Creating the agent", "Created the agent", "create the agent"],
  list_agents: ["Looking at your agents", "Looked at your agents", "look at your agents"],
  update_agent: ["Changing the agent", "Changed the agent", "change the agent"],
  remove_agent: ["Deleting the agent", "Deleted the agent", "delete the agent"],
  coding_agents: ["Looking at your coding agents", "Looked at your coding agents", "look at your coding agents"],
  code_task: ["Handing to a coding agent:", "Handed to a coding agent:", "hand to a coding agent:"],
  delegate: ["Handing over:", "Handed over:", "hand over:"],
  save_routine: ["Saving the routine", "Saved the routine", "save the routine"],
  install_capability: ["Installing", "Installed", "install"],
  skill: ["Learning the steps for", "Learned the steps for", "learn the steps for"]
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const plainName = (tool: string) => tool.replace(/^mcp_/, "").replace(/[._]/g, " ");
/** "Searching the web for" needs something after it. Without it, the sentence ends earlier. */
const whole = (s: string, target?: string) => (target ? s : s.replace(/ ?(for|at|in|about|:)$/, "").replace(/:$/, ""));

export function toolWords(tool: string, running = false): string {
  const w = DOING[tool];
  return w ? w[running ? 0 : 1] : cap(plainName(tool));
}

/** The name of a step in words. Past tense only for what really happened, and a failure never sounds like it is still going. */
export function stepName(tool: string, status: string, target?: string): string {
  const w = DOING[tool];
  if (status === "running") return whole(w ? w[0] : `Using ${plainName(tool)}`, target);
  if (status === "ok") return whole(w ? w[1] : `Used ${plainName(tool)}`, target);
  return whole(`${status === "denied" || status === "cancelled" ? "Did not" : "Could not"} ${w ? w[2] : `use ${plainName(tool)}`}`, target);
}

export const stepWords = (r: ToolRun) => stepName(r.tool, r.status, r.target);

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
