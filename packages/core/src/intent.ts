import { z } from 'zod';
import type { IntentName } from './contracts.js';
import type { LLMProvider } from './llm.js';
import { parseNatural } from './scheduler.js';

export interface IntentResult {
  intent: IntentName;
  confidence: number;
  entities: Record<string, string>;
  needsClarification: boolean;
  /** Set when the language model failed and the regex fallback answered instead. */
  fallbackReason?: string;
}

const INTENTS = ['research', 'automation', 'create_employee', 'delete_employee', 'open_app', 'browse', 'install_capability', 'ui_extension', 'chat'] as const;

const LlmSchema = z.object({
  intent: z.enum(INTENTS),
  confidence: z.number().min(0).max(1),
  entities: z.record(z.string(), z.coerce.string()).default({}),
  needsClarification: z.boolean().default(false)
});

const SYSTEM = `Classify the user's request. Reply with JSON only: {"intent": one of ${INTENTS.join('|')}, "confidence": 0..1, "entities": {string:string}, "needsClarification": boolean}.`;

const URL_RE = /\bhttps?:\/\/[^\s)]+/i;

export function ruleIntent(text: string): IntentResult {
  const t = text.trim();
  const l = t.toLowerCase();
  const url = URL_RE.exec(t)?.[0];
  const done = (intent: IntentName, confidence: number, entities: Record<string, string> = {}, missing = false): IntentResult => ({
    intent,
    confidence,
    entities,
    needsClarification: missing || confidence < 0.5
  });

  if (/\b(delete|remove|fire|dismiss)\b.*\b(agent|employee|worker)s?\b/i.test(t)) {
    const after = /\b(?:agent|employee|worker)s?\b\s+(.+)$/i.exec(t)?.[1]?.trim() ?? '';
    const before = /\b(\w[\w-]*)\s+(?:agent|employee|worker)s?\b/i.exec(t)?.[1] ?? '';
    const name = after || (/^(the|my|a|an|this|that)$/i.test(before) ? '' : before);
    return done('delete_employee', 0.8, { name: name.trim() }, !name.trim());
  }
  if (/\b(every|daily|each (morning|day|hour|evening|night)|remind me|schedule)\b/.test(l) && !/\b(create|hire|add|make)\b.*\b(employee|agent|worker)\b/.test(l)) {
    const schedule = parseNatural(l);
    const action = t.replace(/\b(every\s+(morning|evening|night|afternoon|day|hour|minute|\d+\s*\w+)|daily|each\s+\w+|remind me to|remind me)\b(\s+at\s+\d{1,2}(:\d{2})?\s*(am|pm)?)?/gi, '').replace(/\s+/g, ' ').trim();
    return done('automation', schedule ? 0.9 : 0.6, { schedule: schedule ? JSON.stringify(schedule) : '', task: action || t }, !schedule);
  }
  if (/\b(create|hire|add|make|spin up|set up)\b.*\b(employee|agent|worker|assistant)\b/.test(l)) {
    const role = /\b(?:that|to|who|for)\s+(.+)$/i.exec(t)?.[1] ?? '';
    const name = /\b(?:called|named)\s+["']?([\w\- ]+?)["']?(?:\s+(?:that|to|who|for)\b|$)/i.exec(t)?.[1] ?? '';
    return done('create_employee', 0.85, { role: role.trim(), name: name.trim() });
  }
  if (/\b(install|add|enable|connect)\b.*\b(skill|mcp|plugin|capability|tool|server|extension)\b/.test(l)) {
    return done('install_capability', 0.8, { target: t.replace(/^.*?\b(install|add|enable|connect)\b\s*/i, '').trim() });
  }
  if (/\b(add|create|build|change|customi[sz]e|make)\b.*\b(panel|widget|button|ui|theme|dashboard|view|screen|tab|sidebar)\b/.test(l)) {
    return done('ui_extension', 0.8, { request: t });
  }
  const open = /^(?:please\s+)?(?:open|launch|start|run)\s+(?:the\s+)?(.+)$/i.exec(t);
  if (open && !URL_RE.test(open[1]!)) {
    return done('open_app', 0.9, { app: open[1]!.replace(/\s+(app|application)$/i, '').trim() });
  }
  if (url || /\b(go to|navigate to|browse|visit)\b/.test(l)) {
    const target = url ?? /\b(?:go to|navigate to|browse|visit)\s+(\S+)/i.exec(t)?.[1] ?? '';
    return done('browse', url ? 0.9 : 0.7, { url: target }, !target);
  }
  if (/\b(research|find out|look up|investigate|compare|analy[sz]e|summari[sz]e|search( for)?|what is|what are|who is|who are|how does|how do)\b/.test(l)) {
    const q = t.replace(/^(please\s+)?(research|find out|look up|investigate|search( for)?)\s+/i, '').trim();
    return done('research', 0.8, { query: q });
  }
  return done('chat', 0.55);
}

export class IntentRouter {
  constructor(private provider: LLMProvider) {}

  setProvider(p: LLMProvider): void {
    this.provider = p;
  }

  async resolve(text: string, signal?: AbortSignal): Promise<IntentResult> {
    if (this.provider.kind === 'llm') {
      try {
        const raw = await this.provider.complete({ system: SYSTEM, messages: [{ role: 'user', content: text }], json: true, maxTokens: 300, signal });
        const m = /\{[\s\S]*\}/.exec(raw);
        const parsed = LlmSchema.parse(JSON.parse(m ? m[0] : raw));
        return { ...parsed, needsClarification: parsed.needsClarification || parsed.confidence < 0.5 };
      } catch (err) {
        return { ...ruleIntent(text), fallbackReason: ((err as Error).message || String(err)).slice(0, 200) };
      }
    }
    return ruleIntent(text);
  }
}
