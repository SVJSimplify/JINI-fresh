import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * Work the user started in Claude Code or Codex themselves, outside Jini. Both keep a record of each session as
 * lines of JSON. Only the end of recent ones is read, only to show it on this PC: nothing of it reaches a
 * language model, and nothing is written. The records are not a promised format, so what is missing is left out.
 */
export interface Outside {
  id: string;
  who: string;
  name: string;
  task: string;
  folder: string;
  /** `waiting`: it stopped at something, which is often a question for the user. */
  status: 'working' | 'waiting' | 'done';
  now?: string;
  at: number;
}

/** Longer ago than this, it is not what is going on. */
const RECENT = 45 * 60000;
/** No new line for this long in the middle of a step: it may well be asking something. */
const STUCK = 90000;
const TAIL = 256 * 1024;

type Json = Record<string, unknown>;
const obj = (x: unknown): Json => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Json) : {});
const str = (x: unknown): string => (typeof x === 'string' ? x : '');
const neat = (s: string, n = 200) => s.replace(/<[^>]{1,60}>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

function part(path: string, from: number, size: number): string {
  const fd = openSync(path, 'r');
  try {
    const b = Buffer.alloc(size);
    return b.toString('utf8', 0, readSync(fd, b, 0, size, from));
  } finally {
    closeSync(fd);
  }
}

function lines(text: string): Json[] {
  return text.split('\n').flatMap((l) => {
    try {
      return [obj(JSON.parse(l))];
    } catch {
      return [];
    }
  });
}

/** The newest records below a folder, looked for no deeper than needed. */
function newest(dir: string, depth: number, since: number, out: { path: string; at: number; size: number }[] = []): typeof out {
  let all;
  try {
    all = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of all) {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      if (depth > 0) newest(path, depth - 1, since, out);
    } else if (e.name.endsWith('.jsonl')) {
      try {
        const s = statSync(path);
        if (s.mtimeMs >= since) out.push({ path, at: s.mtimeMs, size: s.size });
      } catch {
        // Gone in the meantime.
      }
    }
  }
  return out;
}

const TOOL: Record<string, string> = { bash: 'Running a command', shell: 'Running a command', exec_command: 'Running a command', edit: 'Changing a file', write: 'Writing a file', multiedit: 'Changing a file', apply_patch: 'Changing files', read: 'Reading a file', grep: 'Searching the code', glob: 'Looking for files', webfetch: 'Reading a page', websearch: 'Searching the web', task: 'Using a subagent', agent: 'Using a subagent', todowrite: 'Planning', update_plan: 'Planning' };
function doing(tool: string, input: unknown): string {
  const i = obj(input);
  const what = str(i.description) || (str(i.file_path) && basename(str(i.file_path).replace(/\\/g, '/'))) || str(i.pattern);
  return `${TOOL[tool.toLowerCase()] ?? `Using ${tool}`}${what ? `: ${neat(what, 90)}` : ''}`;
}

function claude(f: { path: string; at: number; size: number }, now: number): Outside | undefined {
  const all = lines(part(f.path, Math.max(0, f.size - TAIL), Math.min(TAIL, f.size))).filter((l) => l.isSidechain !== true);
  // Started by a program, Jini among them, and not by a person in a terminal.
  if (all.some((l) => /^sdk/.test(str(l.entrypoint)))) return undefined;
  let task = '';
  let title = '';
  let folder = '';
  let last: 'user' | 'step' | 'end' | undefined;
  let step = '';
  for (const l of all) {
    folder = str(l.cwd) || folder;
    if (l.type === 'last-prompt') task = str(l.lastPrompt) || task;
    if (l.type === 'ai-title') title = str(l.aiTitle) || title;
    const m = obj(l.message);
    const parts = Array.isArray(m.content) ? m.content.map(obj) : [];
    if (l.type === 'user' && l.isMeta !== true) {
      last = 'user';
      const said = typeof m.content === 'string' ? m.content : parts.filter((p) => p.type === 'text').map((p) => str(p.text)).join(' ');
      if (said && !parts.some((p) => p.type === 'tool_result')) {
        if (/^\[Request interrupted/.test(said)) last = 'end';
        else {
          task = said;
          step = '';
        }
      }
    } else if (l.type === 'assistant') {
      const tool = parts.filter((p) => p.type === 'tool_use').at(-1);
      if (tool) step = doing(str(tool.name), tool.input);
      last = tool || m.stop_reason === 'tool_use' ? 'step' : m.stop_reason ? 'end' : 'user';
    }
  }
  if (!last || !folder) return undefined;
  return { id: `out:claude:${basename(f.path, '.jsonl')}`, who: 'code:claude', name: 'Claude Code', task: neat(title || task) || 'A session in the terminal', folder, status: last === 'end' ? 'done' : now - f.at > STUCK ? 'waiting' : 'working', ...(step && last !== 'end' ? { now: step } : {}), at: f.at };
}

function codex(f: { path: string; at: number; size: number }, now: number): Outside | undefined {
  // The first line says where it works. It can be long, so only the few fields are looked for.
  const head = part(f.path, 0, Math.min(65536, f.size));
  const cwd = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(head)?.[1];
  if (/"originator"\s*:\s*"[^"]*(?:acp|jini)/i.test(head)) return undefined;
  let folder = cwd ? str(JSON.parse(cwd)) : '';
  let task = '';
  let step = '';
  let last: 'user' | 'step' | 'end' | undefined;
  for (const l of lines(part(f.path, Math.max(0, f.size - TAIL), Math.min(TAIL, f.size)))) {
    const p = obj(l.payload);
    const kind = str(p.type);
    if (l.type === 'turn_context') folder = str(p.cwd) || folder;
    if (kind === 'user_message') {
      task = str(p.message) || task;
      step = '';
      last = 'user';
    } else if (kind === 'task_started' || kind === 'turn_started') last = 'user';
    else if (/^(task_complete|turn_complete|turn_aborted)$/.test(kind)) last = 'end';
    else if (/^(function_call|local_shell_call|custom_tool_call)$/.test(kind)) {
      step = doing(str(p.name) || 'shell', undefined);
      last = 'step';
    } else if (kind === 'agent_message' && !last) last = 'user';
  }
  if (!last || !folder) return undefined;
  return { id: `out:codex:${basename(f.path, '.jsonl')}`, who: 'code:codex', name: 'Codex', task: neat(task) || 'A session in the terminal', folder, status: last === 'end' ? 'done' : now - f.at > STUCK ? 'waiting' : 'working', ...(step && last !== 'end' ? { now: step } : {}), at: f.at };
}

/** What Claude Code and Codex are doing for the user, without Jini in between. Newest first, at most eight. */
export function outside(home: string, env: NodeJS.ProcessEnv, now = Date.now()): Outside[] {
  const since = now - RECENT;
  const read = (at: { path: string; at: number; size: number }[], f: typeof claude) =>
    at
      .sort((a, b) => b.at - a.at)
      .slice(0, 8)
      .flatMap((x) => {
        try {
          return f(x, now) ?? [];
        } catch {
          return [];
        }
      });
  return [...read(newest(join(env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'projects'), 1, since), claude), ...read(newest(join(env.CODEX_HOME || join(home, '.codex'), 'sessions'), 3, since), codex)].sort((a, b) => b.at - a.at).slice(0, 8);
}
