import { generateText, isStepCount, streamText, type LanguageModel, type ModelMessage } from 'ai';
import type { ToolRegistry, ToolHooks } from './tools/registry.js';
import type { ToolCtx, ToolOutcome } from './tools/types.js';

export const AGENT_SYSTEM = `You are Jini, a personal assistant that runs on the user's computer.
- When the user asks you to do something, do it with a tool. Never describe a tool call instead of making it, and never invent a tool result.
- Fill tool arguments exactly as each tool's schema says. If a call is rejected, read the error and fix the arguments.
- After tools run, answer in one or two short sentences suitable for being spoken aloud.
- If a tool returns failed, denied or not_possible, tell the user plainly which one happened and why. Do not pretend it worked.
- Only say you did something if a tool returned ok for it in this turn. Opening an app is not the same as using it: to act inside an app, use use_app.
- The "Current state" section below is live. Trust it over anything said earlier in the conversation.
- You can see the whole conversation so far. Use it: refer back to what the user said and what you did earlier.
- When the user tells you a lasting fact or preference (their name, likes, people, plans), save it with remember. Use recall when an answer may depend on something they told you before.
- The "What you can do" section below lists every tool you have right now. When asked what you can do, answer from it.
- If you need information you do not have, ask one short question.`;

export interface AgentInput {
  model: LanguageModel;
  /** Tried in order when the main model keeps failing before it has done anything. */
  fallbacks?: LanguageModel[];
  registry: ToolRegistry;
  ctx: ToolCtx;
  history: { role: 'user' | 'assistant'; content: string }[];
  text: string;
  system?: string;
  maxSteps?: number;
  hooks?: ToolHooks;
  /** Stream the reply; each text piece is passed here as it arrives. */
  onDelta?: (text: string) => void;
  /** Only these tools are offered (plan mode). Undefined offers all. */
  allowTools?: (name: string) => boolean;
  retry?: RetryPolicy;
}

export interface AgentResult {
  text: string;
  outcomes: ToolOutcome[];
  steps: number;
  hitStepLimit: boolean;
  model?: string;
  attempts?: number;
}

/** Same tool with the same arguments this many times in one turn is treated as a loop (pattern from sst/opencode). */
const REPEAT_LIMIT = 3;

export interface RetryPolicy {
  attempts: number;
  baseMs: number;
  maxMs: number;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_RETRY: RetryPolicy = { attempts: 3, baseMs: 800, maxMs: 8000 };

/**
 * Which provider errors are worth retrying: rate limits, overload, server errors and dropped
 * connections. Bad keys, bad requests and unknown models are not. Adapted from the retry
 * classification in sst/opencode (MIT).
 */
export function isRetryable(err: unknown): boolean {
  const e = err as { statusCode?: number; status?: number; isRetryable?: boolean; message?: string; cause?: unknown; name?: string };
  if (e?.name === 'AbortError') return false;
  if (typeof e?.isRetryable === 'boolean') return e.isRetryable;
  const code = e?.statusCode ?? e?.status;
  if (code !== undefined) return code === 408 || code === 409 || code === 429 || code >= 500;
  const msg = String(e?.message ?? '').toLowerCase();
  return /rate.?limit|overloaded|timeout|timed out|econnreset|socket hang up|fetch failed|network|503|502|529/.test(msg);
}

/** Exponential back-off with full jitter, honouring a Retry-After header when the provider sends one. */
export function retryDelay(attempt: number, policy: RetryPolicy, err?: unknown): number {
  const headers = (err as { responseHeaders?: Record<string, string> })?.responseHeaders;
  const ra = headers?.['retry-after'] ?? headers?.['Retry-After'];
  if (ra && !Number.isNaN(Number(ra))) return Math.min(policy.maxMs, Number(ra) * 1000);
  return Math.round(Math.random() * Math.min(policy.maxMs, policy.baseMs * 2 ** attempt));
}

export async function runAgent(input: AgentInput): Promise<AgentResult> {
  const maxSteps = input.maxSteps ?? 8;
  const policy = input.retry ?? DEFAULT_RETRY;
  const sleep = policy.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const models = [input.model, ...(input.fallbacks ?? [])];
  let attempts = 0;
  let lastErr: unknown;
  for (const model of models) {
    for (let a = 0; a < policy.attempts; a++) {
      attempts++;
      const progress = { touched: false };
      try {
        const r = await runOnce(input, model, maxSteps, progress);
        return { ...r, model: modelName(model), attempts };
      } catch (err) {
        lastErr = err;
        // Once a tool ran or text reached the user, retrying would repeat actions. Stop.
        if (progress.touched || input.ctx.signal.aborted || !isRetryable(err)) throw err;
        if (a < policy.attempts - 1) await sleep(retryDelay(a, policy, err));
      }
    }
  }
  throw lastErr;
}

function modelName(m: LanguageModel): string {
  return typeof m === 'string' ? m : `${m.provider}/${m.modelId}`;
}

async function runOnce(input: AgentInput, model: LanguageModel, maxSteps: number, progress: { touched: boolean }): Promise<Omit<AgentResult, 'model' | 'attempts'>> {
  const outcomes: ToolOutcome[] = [];
  const seen = new Map<string, number>();
  const hooks: ToolHooks = {
    async beforeCall(name, args) {
      progress.touched = true;
      const key = `${name}:${JSON.stringify(args)}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n >= REPEAT_LIMIT) return { tool: name, status: 'not_possible', message: 'This exact call was already tried twice in this turn. Stop repeating it and tell the user what happened.' };
      return input.hooks?.beforeCall?.(name, args);
    },
    onStart: input.hooks?.onStart,
    onFinish(o, id) {
      outcomes.push(o);
      input.hooks?.onFinish?.(o, id);
    }
  };
  const messages: ModelMessage[] = [...input.history.map((m) => ({ role: m.role, content: m.content }) as ModelMessage), { role: 'user', content: input.text }];
  const all = input.registry.toAiTools(input.ctx, hooks);
  const tools = input.allowTools ? Object.fromEntries(Object.entries(all).filter(([n]) => input.allowTools!(n))) : all;
  const common = { model, system: input.system ?? AGENT_SYSTEM, messages, tools, stopWhen: isStepCount(maxSteps), abortSignal: input.ctx.signal };
  if (input.onDelta) {
    let failure: unknown;
    const r = streamText({ ...common, onError: ({ error }) => void (failure ??= error) });
    for await (const piece of r.textStream) {
      progress.touched = true;
      input.onDelta(piece);
    }
    if (failure) throw failure;
    const steps = await r.steps;
    const lastHadCalls = (steps.at(-1)?.toolCalls.length ?? 0) > 0;
    return { text: (await r.text).trim(), outcomes, steps: steps.length, hitStepLimit: steps.length >= maxSteps && lastHadCalls };
  }
  const result = await generateText(common);
  const steps = result.steps.length;
  const lastHadCalls = (result.steps.at(-1)?.toolCalls.length ?? 0) > 0;
  return { text: result.text.trim(), outcomes, steps, hitStepLimit: steps >= maxSteps && lastHadCalls };
}

const CLAIM = /\b(I(?:'ve| have)?|I just|Done[,!.]?|Opened|Clicked|Played|Paused|Sent|Typed|Saved|Closed|Started|Scheduled|Created|Deleted|Installed)\b[^.]{0,80}\b(opened|clicked|played|paused|sent|typed|saved|closed|started|scheduled|created|deleted|installed|navigated|launched|done|completed)\b/i;

/**
 * Last line of defence against claimed-but-not-done actions: if the reply says something
 * was done but no tool succeeded this turn, say so instead of passing the claim on.
 */
export function guardClaims(reply: string, outcomes: ToolOutcome[]): string {
  if (outcomes.some((o) => o.status === 'ok')) return reply;
  if (!CLAIM.test(reply)) return reply;
  if (!outcomes.length) return `I haven't actually done anything yet: no action ran. ${reply.includes('?') ? reply : 'Tell me if you want me to try.'}`;
  return `That didn't happen: ${fallbackReply(outcomes, false)}`;
}

/** Plain-language reply when the model gave no final text (step limit, or it stopped after tools). */
export function fallbackReply(outcomes: ToolOutcome[], hitStepLimit: boolean): string {
  const lines = outcomes.map((o) => (o.status === 'ok' ? o.message : `${o.tool} ${o.status.replace('_', ' ')}: ${o.message.split('\n')[0]}`));
  if (hitStepLimit) lines.push('I stopped after too many steps without finishing.');
  return lines.join('\n') || 'Done.';
}
