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
const POLITE = /^(?:(?:hey|ok|okay)\s+)?(?:jini[,\s]+)?(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+)?(?:please\s+)?/i;
/** "example.com", "news.site.org/path": something that can be a web address. */
const HOST_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/\S*)?$/i;
/** Words that show up after "open", "run" and "start" in ordinary sentences, never in an app's name. */
const NOT_AN_APP = /\b(before|after|when|while|until|because|if|so|then|my|your|our|this|that|these|those|from|with|about|again|over)\b/i;

export function ruleIntent(text: string): IntentResult {
  const t = text.trim();
  const l = t.toLowerCase();
  /** The request without "please", "can you" and the like, so rules can look at how it starts. */
  const ask = t.replace(POLITE, '');
  const starts = (re: RegExp) => re.test(ask);
  const url = URL_RE.exec(t)?.[0];
  const done = (intent: IntentName, confidence: number, entities: Record<string, string> = {}, missing = false): IntentResult => ({
    intent,
    confidence,
    entities,
    needsClarification: missing || confidence < 0.5
  });

  if (starts(/^(delete|remove|fire|dismiss)\b.*\b(agent|employee|worker)s?\b/i)) {
    const after = /\b(?:agent|employee|worker)s?\b\s+(.+)$/i.exec(t)?.[1]?.trim() ?? '';
    const before = /\b(\w[\w-]*)\s+(?:agent|employee|worker)s?\b/i.exec(t)?.[1] ?? '';
    const name = after || (/^(the|my|a|an|this|that)$/i.test(before) ? '' : before);
    return done('delete_employee', 0.8, { name: name.trim() }, !name.trim());
  }
  const schedule = parseNatural(l);
  // "Remind me" and "schedule" ask for it outright. Otherwise a readable time has to open or close the request.
  const wants = starts(/^(remind me|set (?:a|an) (?:reminder|alarm)|schedule)\b/i) || (schedule !== null && starts(/^(every|each|daily (?!stand|notes?|report|log)|at\s)/i)) || (schedule !== null && /\b(every|each)\s+\w+(\s+at\s+[\w:. ]+)?[.!]?$/i.test(ask) && !/\?$/.test(ask));
  if (wants && !starts(/^(create|hire|add|make)\b.*\b(employee|agent|worker)\b/i)) {
    const action = ask
      .replace(/\b(every\s+\d+\s*\w+|every\s+\w+(?:(?:\s*,\s*|\s+and\s+)\w+day)*|daily|each\s+\w+|in\s+(?:an?|\d+)\s+(?:second|sec|minute|min|hour|hr|day)s?|remind me|today|tonight|tomorrow(?:\s+(?:morning|afternoon|evening|night))?)\b/gi, ' ')
      .replace(/\bat\s+(noon|midday|midnight|\d{1,2}(:\d{2})?\s*(am|pm)?)(?=\s|$|[,.])/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(to|that|about)\s+/i, '');
    return done('automation', schedule ? 0.9 : 0.6, { schedule: schedule ? JSON.stringify(schedule) : '', task: action || t }, !schedule);
  }
  if (starts(/^(create|hire|add|make|spin up|set up)\s+(?:me\s+)?(?:(?:a|an|another|new|the)\s+)*(?:[\w-]+\s+){0,2}(employee|agent|worker|assistant)\b(?!\s+(list|screen|page|tab|panel|view|table))/i)) {
    const role = /\b(?:that|to|who|for)\s+(.+)$/i.exec(t)?.[1] ?? '';
    const name = /\b(?:called|named)\s+["']?([\w\- ]+?)["']?(?:\s+(?:that|to|who|for)\b|$)/i.exec(t)?.[1] ?? '';
    return done('create_employee', 0.85, { role: role.trim(), name: name.trim() });
  }
  if (starts(/^install\s+\S/i) || starts(/^(add|enable|connect)\s+(?!to\b).*\b(skill|mcp|plugin|capability|extension)\b/i)) {
    return done('install_capability', 0.8, { target: t.replace(/^.*?\b(install|add|enable|connect)\b\s*/i, '').trim() });
  }
  if (starts(/^(add|create|build|change|customi[sz]e|make)\b.*\b(panel|widget|button|ui|theme|dashboard|view|screen|tab|sidebar)\b/i)) {
    return done('ui_extension', 0.8, { request: t });
  }
  const open = /^(?:open|launch|start|run)\s+(?:the\s+)?(.+?)[.!]?$/i.exec(ask);
  const app = open?.[1]?.replace(/\s+(app|application)$/i, '').trim() ?? '';
  if (HOST_RE.test(app)) return done('browse', 0.9, { url: app });
  if (app && !URL_RE.test(app) && app.split(/\s+/).length <= 4 && !NOT_AN_APP.test(app)) {
    return done('open_app', 0.9, { app });
  }
  const place = /^(?:go to|navigate to|browse(?: to)?|visit|open)\s+(\S+?)[.,!]?$/i.exec(ask)?.[1] ?? '';
  if (url || HOST_RE.test(place)) {
    return done('browse', url ? 0.9 : 0.85, { url: url ?? place });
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
