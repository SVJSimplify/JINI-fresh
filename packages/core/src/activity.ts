import type { AuditEvent } from './contracts.js';

/** What Jini did, for people: one line for each thing, with why, and how it was allowed. */
export interface Act {
  id: number;
  at: number;
  /** The tool or kind of action. The window has words for it. */
  what: string;
  detail: string;
  /** What the user had asked for. */
  why?: string;
  who: string;
  ok: boolean;
  allowed: 'everyday' | 'you' | 'rule' | 'refused' | 'unanswered';
}

const BOOKS = new Set(['chat.reply', 'info', 'todo_write', 'skill', 'result_query', 'background_job', 'recall', 'find_app', 'llm.request', 'desktop.apps', 'desktop.windows', 'desktop.list', 'coding_agents', 'list_agents']);
/** A yes for one of these is followed by its own action, so the two become one line. */
const NEAR_MS = 15 * 60000;

export function activity(log: (AuditEvent & { id: number })[], limit = 200): Act[] {
  const out: Act[] = [];
  const used = new Set<number>();
  const asks = log.filter((e) => e.kind === 'permission');
  for (const e of log) {
    if (out.length >= limit) break;
    if (used.has(e.id) || BOOKS.has(e.action) || (e.action === 'desktop.launch' && e.actor !== 'user')) continue;
    const who = /^job:/.test(e.actor) ? 'background' : e.actor === 'user' ? 'you' : /^helper:/.test(e.actor) ? 'agent' : 'jini';
    if (e.kind === 'permission') {
      if (e.decision === 'denied') out.push({ id: e.id, at: e.ts, what: e.action, detail: clean(e.detail), why: e.why, who, ok: false, allowed: /timed out|not open to ask|no approver/.test(e.detail) ? 'unanswered' : 'refused' });
      continue;
    }
    // The question that let this happen: the latest one before it, by the same worker.
    const ask = asks.find((a) => !used.has(a.id) && a.id < e.id && e.ts - a.ts < NEAR_MS && a.actor.split(' ')[0] === e.actor.split(' ')[0] && (a.action === e.action || (e.action === 'use_app' && /^(app\.careful|using )/.test(a.action)) || (e.action === 'save_file' && a.action.startsWith('file.')) || (e.action === 'take_photo' && a.action === 'camera.photo')));
    if (ask) used.add(ask.id);
    out.push({ id: e.id, at: e.ts, what: e.action, detail: clean(e.detail), why: e.why, who, ok: e.decision !== 'failed', allowed: ask?.decision === 'approved' ? 'you' : ask && /by your rule/.test(ask.detail) ? 'rule' : 'everyday' });
  }
  return out;
}

/** The log adds a tool's raw input and the reason in brackets. People get the sentence. */
const clean = (s: string) => s.replace(/\s*\{[\s\S]*\}(?=\s*(\(|$))/, '').replace(/\s*\((automatic|approved by user|denied by user|allowed by your rule[^)]*)\)\s*$/, '').split('\n')[0]!.replace(/ ?\[\d+\](?= \w)/g, '').slice(0, 400);
