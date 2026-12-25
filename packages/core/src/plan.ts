import type { Aside } from './contracts.js';
import { generateText, type LanguageModel } from 'ai';
import { firstJsonObject } from './llm.js';

/**
 * Plans for requests that take several steps. A separate, small model call proposes one in a fixed
 * shape; everything in it is checked here, so a weak model can at worst give no plan, never a broken one.
 */

export const nowText = (d = new Date()): string => d.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export type StepState = 'todo' | 'doing' | 'done' | 'failed' | 'skipped';

export interface Step {
  id: string;
  /** What to do, in the user's language and in plain words. */
  text: string;
  /** "Jini", the name of one of the user's agents, or a coding agent. */
  who: string;
  /** Why that one. */
  why?: string;
  /** Ids of the steps whose results it needs. */
  needs: string[];
  state: StepState;
  result?: string;
  /** What was really done for it. */
  tools: { key?: string; tool: string; /** What it is, in the words of the program that does it. */ title?: string; args?: unknown; status: string; note?: string; startedAt?: number; ms?: number; /** All it answered, shortened. */ out?: string }[];
  /** What was thought and said on the way. */
  asides?: Aside[];
  startedAt?: number;
  endedAt?: number;
  /** The folder a coding agent worked in for it. */
  folder?: string;
  /** The terminal in which that can be watched. */
  view?: string;
  /** It failed, and another way was planned for it. */
  replaced?: boolean;
  /** The last step looks whether the goal was really met. */
  check?: boolean;
}

export interface Draft {
  goal: string;
  steps: Step[];
}

/** Somebody work can be given to. */
export interface Worker {
  name: string;
  job: string;
}

const GO_ON = /^(sure|yes|yeah|yep|yup|ok|okay|k|fine|great|perfect|alright|right|go( ahead)?|go on|do (it|that|so)|please( do)?|continue|carry on|keep going|proceed|sounds good|that'?s? (fine|good|right)|no|nope|not now|stop|cancel|never ?mind|thanks|thank you|thx|cool|nice|good|haan|ha|theek hai|accha)\b[\s,.!]*(please|then|thanks|jini|genie|go ahead|do it|do that|continue)?[\s.!]*$/i;
const VERB = /\b(open|play|find|search|look up|look for|compare|write|make|create|build|send|email|message|book|plan|organi[sz]e|research|summari[sz]e|download|install|check|read|remind|fix|test|set up|rename|move|convert|collect|gather|track|schedule|draft|prepare|list|sort|translate|calculate|save|update|buy|order|post|clean|copy|investigate|analy[sz]e|design|review|get|put|add|tell|show)\b/gi;
const BIG = /\b(research|compare|organi[sz]e|build|prepare|set up|find out|which (of|one)|investigate|analy[sz]e|plan (a|an|my|the|out|for)|find (me )?(the )?(best|cheapest|three|3|five|5|some|a few)|step by step|in detail|report|itinerary)\b/i;
const JOIN = /(\band then\b|\bthen\b|\bafter (that|this)\b|\bafterwards\b|\bfinally\b|\bfirst\b|\band\b|[,;\n])/gi;

/** "Sure" and "yes" go on with what is there. They never start or name anything. */
export const goesOn = (text: string) => GO_ON.test(text.trim());

const ASKS = /^(?:(?:hey|hi|hello|ok|okay|so|um+|uh+|and|well|jini|genie|please|quick question|one question)[\s,.:!-]+)*(?:what(?!\s+(?:about|if)\b)|why|how(?!\s+about\b)|who|whom|whose|when|where|which|is|are|am|was|were|(?:do|does|did|has|have|had|should|would|could|can|will|may)\s+(?:i|we|they|he|she|it|this|that|there|people|anyone|somebody|someone)\b|do\s+you|does\b|did\s+you|have\s+you|are\s+you|(?:can|could)\s+you\s+(?:tell|explain|say|see|hear)|tell\s+me\s+(?:about|why|how|what|who|when|where|which|if|whether)|explain)\b/i;
const THEN_DO = /(?:[,.?!;]\s*|\band\s+(?:then\s+|also\s+)?|\bthen\s+)(?:please\s+)?(?:make|create|build|write|save|send|fix|install|open|book|set up|put|organi[sz]e|download|rename|move|prepare|draft)\b/i;
/** Something the person wants to know, not something to be done. It gets an answer, and never "I'm on it". */
export const isQuestion = (text: string): boolean => ASKS.test(text.trim()) && !THEN_DO.test(text);

/** Whether it is worth asking for a plan at all. The planner itself can still say it is simple. */
export function mayNeedPlan(text: string): boolean {
  const t = text.trim();
  if (goesOn(t) || t.startsWith('/') || isQuestion(t)) return false;
  const words = t.split(/\s+/).length;
  if (words < 5 || t.length > 6000) return false;
  const verbs = new Set([...t.matchAll(VERB)].map((m) => m[0].toLowerCase())).size;
  const joins = (t.match(JOIN) ?? []).length;
  if (BIG.test(t) && words >= 6) return true;
  if (verbs >= 2 && joins >= 1 && words >= 7) return true;
  if (/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(t)) return words >= 10;
  // A long message is often a story or a question, so it needs something to do in it.
  return words >= 30 && verbs >= 2;
}

const PROMPT = `You break a request into a short plan for a personal assistant that runs on the user's computer. The assistant can search and read the web, open and use apps, run commands, use a terminal, read, search and change files, look at the screen, play videos, set reminders, remember things, build 3D models, and give work to others.

Answer with one JSON object and nothing else:
{"simple": false, "goal": "what the user wants, one plain sentence", "steps": [{"do": "one clear action with a result", "who": "Jini", "why": "", "after": []}], "check": "how to see that the goal is met"}

Rules:
- If one or two quick actions are enough, or it is a question or a chat, answer {"simple": true}.
- 2 to 6 steps, as few as it takes. The result is told to the user by itself, so that is not a step. Each step is something real to do, not "understand the request" or "think". Name the thing it is about.
- "after" lists the numbers of earlier steps whose results this one needs. Steps that do not need each other have an empty list, and are then done at the same time by different workers. Two steps that change the same files need each other.
- "who" is one name from the list of workers. Use another worker than Jini only when the step fits its job, and say why in a few words.
- Never add anything the user did not ask for: no buying, sending or deleting unless they said so.
- Write in the user's language, with no technical words and no names of tools.`;

const FILLER = /^(understand|clarify|think|analy[sz]e (the |your )?(request|question)|parse|interpret|confirm (the )?(request|requirements)|identify (the )?(user'?s? )?(needs|request))\b/i;
const TELLING = /^(present|share|deliver|show|give|send|report|tell|communicate|provide)\b.*\b(to|with) (the )?user\b/i;
const CHECKING = /^(check|verify|make sure|confirm|double.?check|review)\b.*\b(goal|everything|result|all (steps|done)|completed?|worked)\b/i;

export interface PlanContext {
  workers: Worker[];
  /** What memory holds that may matter. */
  notes?: string;
  now?: string;
  /** Jobs that already run, so a remark about one is not taken for a new job. */
  running?: string;
  signal?: AbortSignal;
  /** Part of a plan that is already under way, where a single step can be all that is missing. */
  rest?: boolean;
}

export async function makePlan(model: LanguageModel, request: string, c: PlanContext): Promise<Draft | null> {
  const ask = (extra: string) =>
    generateText({
      model,
      system: PROMPT,
      prompt: `Workers:\n- Jini: does everything the others are not better at\n${c.workers.map((w) => `- ${w.name}: ${w.job}`).join('\n')}\n${c.now ? `\nNow: ${c.now}` : ''}${c.notes ? `\n${c.notes.trim()}` : ''}${c.running ? `\n\nAlready under way:\n${c.running}\nIf the request only changes, answers or asks about one of these, answer {"simple": true}.` : ''}\n\nRequest:\n${request.slice(0, 14000)}${extra}`,
      abortSignal: AbortSignal.any([AbortSignal.timeout(130000), ...(c.signal ? [c.signal] : [])]),
      maxRetries: 1
    });
  const first = readPlan((await ask('')).text, request, c.workers, c.rest);
  if (first !== 'broken') return first;
  const second = readPlan((await ask('\n\nAnswer with the JSON object only.')).text, request, c.workers, c.rest);
  return second === 'broken' ? null : second;
}

const say = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().replace(/^\d+[.)]\s*/, '').slice(0, n) : '');

/** Turns what the model wrote into a plan that can be carried out, or null for a simple request. */
export function readPlan(text: string, request: string, workers: Worker[], rest = false): Draft | null | 'broken' {
  const j = firstJsonObject(text);
  if (!j) return 'broken';
  if (j.simple === true) return null;
  if (!Array.isArray(j.steps)) return 'broken';
  const steps: Step[] = [];
  /** Where a step of the model's list ended up here. */
  const at = new Map<number, string>();
  const seen = new Set<string>();
  (j.steps as unknown[]).slice(0, 10).forEach((raw, i) => {
    const s = (raw && typeof raw === 'object' ? raw : { do: raw }) as Record<string, unknown>;
    const what = say(s.do ?? s.step ?? s.text ?? s.task, 200);
    const key = what.toLowerCase();
    if (what.length < 4 || seen.has(key) || FILLER.test(what) || CHECKING.test(what) || TELLING.test(what)) return;
    seen.add(key);
    const want = say(s.who, 60).toLowerCase();
    const worker = workers.find((w) => w.name.toLowerCase() === want) ?? workers.find((w) => want.length > 2 && w.name.toLowerCase().includes(want));
    const id = `s${steps.length + 1}`;
    // Left out, the order they were written in counts.
    const listed = Array.isArray(s.after) ? s.after : typeof s.after === 'number' ? [s.after] : undefined;
    const after = (listed ?? []).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= i);
    steps.push({ id, text: what.replace(/^./, (x) => x.toUpperCase()), who: worker?.name ?? 'Jini', why: worker ? say(s.why, 120) || undefined : undefined, needs: listed ? [...new Set(after.flatMap((n) => at.get(n) ?? []))] : steps.slice(-1).map((x) => x.id), state: 'todo', tools: [] });
    at.set(i + 1, id);
  });
  // One step that repeats the request is not a plan.
  if (steps.length < (rest ? 1 : 2)) return null;
  const keep = steps.slice(0, 7);
  const ids = new Set(keep.map((s) => s.id));
  for (const s of keep) s.needs = s.needs.filter((n) => ids.has(n));
  const check = say(j.check, 200);
  keep.push({ id: 'check', text: check ? `Check: ${check.replace(/^check( that| if| whether)?:?\s*/i, '')}` : 'Check that it is really done', who: 'Jini', needs: keep.map((s) => s.id), state: 'todo', tools: [], check: true });
  return { goal: say(j.goal, 160) || request.replace(/\s+/g, ' ').slice(0, 160), steps: keep };
}

/** The next steps that can be done: everything they need is there. */
export const ready = (steps: Step[]): Step[] => steps.filter((s) => s.state === 'todo' && s.needs.every((n) => ['done', 'skipped'].includes(steps.find((x) => x.id === n)?.state ?? 'done')));

/** Whoever waits for a step that failed cannot go on, except the last look at the whole. */
export function skipBlocked(steps: Step[]): void {
  for (let again = true; again; ) {
    again = false;
    for (const s of steps) {
      if (s.state !== 'todo' || s.check) continue;
      const bad = s.needs.find((n) => ['failed', 'skipped'].includes(steps.find((x) => x.id === n)?.state ?? ''));
      if (!bad) continue;
      s.state = 'skipped';
      s.result = 'Not done, because a step before it did not work.';
      again = true;
    }
  }
}

/** Steps that are done stay. The rest is replaced by what the model proposes now. */
export async function replan(model: LanguageModel, plan: { goal: string; request: string; steps: Step[] }, why: string, c: PlanContext): Promise<Step[] | null> {
  const done = plan.steps.filter((s) => s.state === 'done' && !s.check);
  const told = done.map((s) => `- ${s.text}: ${(s.result ?? '').replace(/\s+/g, ' ').slice(0, 500)}`).join('\n') || '- nothing yet';
  const left = plan.steps.filter((s) => s.state !== 'done' && !s.check).map((s) => `- ${s.text}${s.state === 'failed' ? ` (did not work: ${(s.result ?? '').slice(0, 200)})` : ''}`).join('\n');
  const draft = await makePlan(model, `${plan.request}\n\nThis is already under way.\nDone:\n${told}\nNot done:\n${left}\n${why}\nPlan only what is still to do, as steps. One step is fine. Never answer "simple".`, { ...c, rest: true }).catch(() => null);
  if (!draft) return null;
  const n = done.length;
  const id = (x: string) => (x === 'check' ? x : `r${plan.steps.length}-${x}`);
  const next = draft.steps.map((s) => ({ ...s, id: id(s.id), needs: s.check ? [] : s.needs.map(id) }));
  const all = [...done, ...next.slice(0, Math.max(1, 9 - n)).filter((s) => !s.check), next.at(-1)!];
  all.at(-1)!.needs = all.slice(0, -1).map((s) => s.id);
  return all;
}
