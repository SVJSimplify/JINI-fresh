import { generateText, isStepCount, type LanguageModel, type ModelMessage } from 'ai';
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
  registry: ToolRegistry;
  ctx: ToolCtx;
  history: { role: 'user' | 'assistant'; content: string }[];
  text: string;
  system?: string;
  maxSteps?: number;
  hooks?: ToolHooks;
}

export interface AgentResult {
  text: string;
  outcomes: ToolOutcome[];
  steps: number;
  hitStepLimit: boolean;
}

/** Same tool with the same arguments this many times in one turn is treated as a loop (pattern from sst/opencode). */
const REPEAT_LIMIT = 3;

export async function runAgent(input: AgentInput): Promise<AgentResult> {
  const maxSteps = input.maxSteps ?? 8;
  const outcomes: ToolOutcome[] = [];
  const seen = new Map<string, number>();
  const hooks: ToolHooks = {
    beforeCall(name, args) {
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
  const result = await generateText({
    model: input.model,
    system: input.system ?? AGENT_SYSTEM,
    messages,
    tools: input.registry.toAiTools(input.ctx, hooks),
    stopWhen: isStepCount(maxSteps),
    abortSignal: input.ctx.signal
  });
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
