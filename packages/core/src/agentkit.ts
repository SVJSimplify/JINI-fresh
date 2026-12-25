/**
 * Agent features around the core loop: a to-do list, plan mode, helper agents and saved routines.
 *
 * Credits (see THIRD_PARTY_NOTICES.md):
 * - The to-do tool description is copied from sst/opencode (MIT), packages/core/src/tool/todowrite.txt.
 * - Plan mode follows sst/opencode's plan plugin and Cline's Plan/Act modes (Apache-2.0).
 * - Helper agents follow Cline's spawn-agent tool and OpenCode's subagent depth limit.
 * - Routines read the recipe format of block/goose (Apache-2.0): title, instructions or
 *   prompt, parameters, and an optional list of extensions.
 */
import { z } from 'zod/v4';
import type { ToolRegistry } from './tools/registry.js';
import { defineTool, type ToolCtx, type ToolDef } from './tools/types.js';

// ---------------------------------------------------------------- to-do list

export const TODO_DOC = `Create and update a todo list for the current session. The user sees it as your working plan.

Use it proactively when a task has 3 or more distinct steps, or when the user gives several tasks or asks for a todo list. Skip it for a single simple task or a purely conversational request. When in doubt, use it.

- Send the full list on every call; it replaces the previous one.
- Mark items \`in_progress\` when you start them and \`completed\` as soon as they're actually done.
- Only call it when the list changes.`;

export interface Todo {
  text: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export function todoTool(get: () => string | undefined, save: (sessionId: string, todos: Todo[]) => void): ToolDef {
  return defineTool({
    name: 'todo_write',
    summary: 'Write or update the to-do list for this chat, which the user sees as your plan.',
    doc: TODO_DOC,
    args: z.object({
      todos: z.array(z.object({ text: z.string().min(1).max(200), status: z.enum(['pending', 'in_progress', 'completed']) })).max(30)
    }),
    examples: [
      { say: 'plan a trip to Goa', call: { todos: [{ text: 'Find flights', status: 'in_progress' }, { text: 'Shortlist hotels', status: 'pending' }] } },
      { say: '(after finishing step one)', call: { todos: [{ text: 'Find flights', status: 'completed' }, { text: 'Shortlist hotels', status: 'in_progress' }] } }
    ],
    risk: 'automatic',
    timeoutMs: 2000,
    run: async ({ todos }, ctx) => {
      const sid = ctx.sessionId ?? get();
      if (!sid) return { status: 'not_possible', reason: 'No chat is open' };
      save(sid, todos);
      const done = todos.filter((t) => t.status === 'completed').length;
      return { status: 'ok', say: `To-do list saved: ${done} of ${todos.length} done` };
    }
  }) as unknown as ToolDef;
}

// ---------------------------------------------------------------- plan mode

export type AgentMode = 'act' | 'plan';

export const PLAN_PROMPT = `\n\nYou are in Plan mode. Look things up and discuss the plan with the user, and write it with todo_write. Do not take actions that change anything: no opening apps, clicking, typing, installing, scheduling or sending. If the user asks you to carry it out, tell them to switch to Act mode.`;

/** Tools that only look things up. In plan mode nothing else is offered. */
export const READ_ONLY_TOOLS = new Set(['web_search', 'read_file', 'search_files', 'read_webpage', 'browser_tabs', 'browser_read', 'list_windows', 'inspect_window', 'look_at_app', 'recall', 'find_app', 'list_agents', 'coding_agents', 'result_query', 'skill', 'todo_write', 'delegate', 'jini_screen']);

/** In plan mode only tools that cannot change anything are offered. */
export function planFilter(_registry?: ToolRegistry): (name: string) => boolean {
  return (name) => READ_ONLY_TOOLS.has(name);
}

// ---------------------------------------------------------------- helper agents

export interface HelperProfile {
  name: string;
  description: string;
  prompt: string;
  tools?: string[];
  /** Set for agents the user made: their work is counted and kept. */
  id?: string;
  /** One line on what it is doing or did last. */
  state?: string;
}

export const MAX_HELPER_DEPTH = 2;

/**
 * Lets the agent hand a self-contained sub-job to a helper with its own instructions and,
 * optionally, a narrower set of tools. The helper runs through the same tool registry, so
 * every permission rule and approval still applies, and its result comes back as text.
 */
export function helperTool(opts: {
  profiles: () => HelperProfile[];
  depth: number;
  run: (input: { task: string; profile?: HelperProfile; depth: number; ctx: ToolCtx }) => Promise<{ text: string; ok: number; failed: number }>;
}): ToolDef {
  return defineTool({
    name: 'delegate',
    summary: 'Hand a self-contained sub-job to a helper agent and get its result back.',
    doc: 'Use for a separate piece of work that needs several steps of its own, like researching one option while you handle another. Give the helper everything it needs in "task", because it does not see this chat. Pick one of the user\'s agents or a helper by name when its job fits, and always when the user names one.',
    args: z.object({ task: z.string().min(10).max(4000), helper: z.string().optional() }),
    examples: [
      { say: 'compare two laptops', call: { task: 'Find the current price and battery life of the Dell XPS 13 on dell.com and summarise in 3 lines.' } },
      { say: 'use the reviewer helper', call: { task: 'Review the text below for unclear sentences: ...', helper: 'reviewer' } }
    ],
    risk: 'automatic',
    timeoutMs: 600000,
    run: async ({ task, helper }, ctx) => {
      if (opts.depth >= MAX_HELPER_DEPTH) return { status: 'not_possible', reason: 'Helpers cannot start more helpers this deep. Do this part yourself.' };
      const all = opts.profiles();
      const want = helper?.trim().toLowerCase().replace(/^(the\s+)?(.+?)(\s+agent)?$/, '$2');
      const near = want ? all.filter((p) => p.name.toLowerCase().includes(want)) : [];
      const profile = want ? (all.find((p) => p.name.toLowerCase() === helper!.trim().toLowerCase()) ?? all.find((p) => p.name.toLowerCase() === want) ?? (near.length === 1 ? near[0] : undefined)) : undefined;
      if (helper && !profile) return { status: 'not_possible', reason: `No helper named "${helper}". Available: ${opts.profiles().map((p) => p.name).join(', ') || 'none'}` };
      const r = await opts.run({ task, profile, depth: opts.depth + 1, ctx });
      const who = profile?.name ?? 'The helper';
      return { status: 'ok', say: `${who} finished${r.ok + r.failed ? ` (${r.ok} steps worked${r.failed ? `, ${r.failed} did not` : ''})` : ''}. Result:\n${r.text.slice(0, 6000)}`, data: r.text.length > 6000 ? r.text.slice(6000) : undefined };
    }
  }) as unknown as ToolDef;
}

// ---------------------------------------------------------------- routines

export interface Routine {
  id: string;
  title: string;
  description?: string;
  /** What Jini should do. {{param}} placeholders are filled from `parameters`. */
  instructions: string;
  parameters?: { key: string; description?: string; default?: string; required?: boolean }[];
  createdAt: number;
}

/** Fill {{key}} placeholders; missing required values are reported. */
export function renderRoutine(r: Routine, values: Record<string, string>): { text: string; missing: string[] } {
  const missing: string[] = [];
  const text = r.instructions.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (_, k: string) => {
    const p = r.parameters?.find((x) => x.key === k);
    const v = values[k] ?? p?.default;
    if (v === undefined) {
      missing.push(k);
      return `{{${k}}}`;
    }
    return v;
  });
  return { text, missing };
}

/**
 * Read a Goose-style recipe (YAML or JSON). Only the fields Jini uses are read:
 * title, description, instructions or prompt, and parameters.
 */
export function parseRecipe(src: string, id: string): Routine {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(src) as Record<string, unknown>;
  } catch {
    obj = parseSimpleYaml(src);
  }
  const instructions = String(obj.instructions ?? obj.prompt ?? '').trim();
  if (!instructions) throw new Error('A routine needs instructions or a prompt');
  const params = Array.isArray(obj.parameters) ? (obj.parameters as Record<string, unknown>[]) : [];
  return {
    id,
    title: String(obj.title ?? id),
    description: obj.description ? String(obj.description) : undefined,
    instructions,
    parameters: params.map((p) => ({ key: String(p.key), description: p.description ? String(p.description) : undefined, default: p.default !== undefined ? String(p.default) : undefined, required: p.requirement === 'required' })),
    createdAt: Date.now()
  };
}

/** Enough YAML for recipes: top-level scalars, block scalars (|) and a list of flat maps. */
export function parseSimpleYaml(src: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const lines = src.replace(/\r/g, '').split('\n');
  const unq = (v: string) => v.trim().replace(/^(['"])(.*)\1$/, '$2');
  for (let i = 0; i < lines.length; i++) {
    const m = /^([\w-]+):\s*(.*)$/.exec(lines[i]!);
    if (!m) continue;
    const [, key, rest] = m;
    if (rest === '|' || rest === '>' || rest === '|-' || rest === '>-') {
      const body: string[] = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]!) || lines[i + 1] === '')) body.push(lines[++i]!.replace(/^ {2}/, ''));
      out[key!] = rest.startsWith('>') ? body.join(' ').trim() : body.join('\n').trim();
    } else if (rest === '') {
      const items: Record<string, string>[] = [];
      while (i + 1 < lines.length && /^\s*-\s|^\s{2,}\w/.test(lines[i + 1]!)) {
        const l = lines[++i]!;
        const item = /^\s*-\s+([\w-]+):\s*(.*)$/.exec(l);
        if (item) items.push({ [item[1]!]: unq(item[2]!) });
        else {
          const kv = /^\s+([\w-]+):\s*(.*)$/.exec(l);
          if (kv && items.length) items[items.length - 1]![kv[1]!] = unq(kv[2]!);
        }
      }
      out[key!] = items;
    } else out[key!] = unq(rest!);
  }
  return out;
}
