/**
 * Optional engine: runs Jini's turn on Cline's agent loop (@cline/agents, Apache-2.0,
 * Copyright Cline Bot Inc.) instead of Jini's own loop. Turned on with the setting
 * agent.engine = "cline". Jini's tools, permission rules, approvals, hooks and honesty
 * check are unchanged, because every tool call still goes through Jini's ToolRegistry.
 */
import { Agent } from '@cline/agents';
import { BLIND, repeatGuard, type AgentInput, type AgentResult } from './agent.js';
import type { ProviderConfig } from './llm.js';
import type { ToolOutcome } from './tools/types.js';

export function clineProvider(c: ProviderConfig): { providerId: string; modelId: string; apiKey: string; baseUrl?: string } {
  if (c.kind === 'anthropic') return { providerId: 'anthropic', modelId: c.model, apiKey: c.apiKey, baseUrl: c.baseUrl || undefined };
  return { providerId: 'openai-compatible', modelId: c.model, apiKey: c.apiKey, baseUrl: c.baseUrl };
}

export async function runClineAgent(input: AgentInput, provider: ProviderConfig): Promise<AgentResult> {
  const outcomes: ToolOutcome[] = [];
  const hooks = {
    beforeCall: repeatGuard(input.hooks?.beforeCall),
    onStart: input.hooks?.onStart,
    onFinish(o: ToolOutcome, id?: string) {
      outcomes.push(o);
      input.hooks?.onFinish?.(o, id);
    }
  };
  const names = input.registry.names().filter((n) => !input.allowTools || input.allowTools(n));
  const tools = input.registry.catalog().filter((t) => names.includes(t.name)).map((t) => ({
    name: t.name,
    description: `${t.summary}\n${t.doc}`,
    inputSchema: t.parameters as Record<string, unknown>,
    execute: async (args: unknown, ctx?: { toolCallId?: string }) => {
      const o = await input.registry.call(t.name, args, { ...input.ctx, callId: ctx?.toolCallId }, hooks);
      return { status: o.status, message: o.message, data: o.data };
    }
  }));
  const history = input.history.map((m, i) => ({ id: `h${i}`, role: m.role, content: [{ type: 'text' as const, text: m.content }], createdAt: Date.now() }));
  const agent = new Agent({
    ...clineProvider(provider),
    systemPrompt: input.system,
    tools: tools as never,
    initialMessages: history as never,
    maxIterations: input.maxSteps ?? 8
  } as never);
  const stop = () => agent.abort('cancelled');
  input.ctx.signal.throwIfAborted();
  input.ctx.signal.addEventListener('abort', stop, { once: true });
  const unsub = input.onDelta ? agent.subscribe((e: unknown) => (e as { type: string; text?: string }).type === 'assistant-text-delta' && input.onDelta!((e as { text: string }).text)) : undefined;
  try {
    const r = await agent.run(input.pictures?.length ? `${input.text}\n\n${BLIND}` : input.text);
    const limit = r.iterations >= (input.maxSteps ?? 8);
    // Running out of steps is a normal ending, not a provider failure.
    if (r.status === 'aborted' || input.ctx.signal.aborted) throw input.ctx.signal.reason ?? new Error('cancelled');
    if (r.error && !limit) throw r.error;
    return { text: (r.outputText ?? '').trim(), outcomes, steps: r.iterations, hitStepLimit: limit, model: `cline/${provider.model}`, attempts: 1 };
  } finally {
    unsub?.();
    input.ctx.signal.removeEventListener('abort', stop);
  }
}
