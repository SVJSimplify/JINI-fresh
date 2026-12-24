import type { z } from 'zod/v4';
import type { RiskLevel } from '../contracts.js';

/**
 * How a tool call ended. The model and the UI both see this, so a failure is never silent:
 * - ok: the tool ran and succeeded
 * - failed: the tool ran and broke (network, crash, timeout)
 * - rejected_args: the model filled the form wrong; nothing ran
 * - denied: permission was refused; nothing ran
 * - not_possible: a valid request that can't be done here (e.g. no browser extension)
 * - unknown_tool: the model named a tool that doesn't exist
 */
export type ToolStatus = 'ok' | 'failed' | 'rejected_args' | 'denied' | 'not_possible' | 'unknown_tool';

export interface ToolOutcome {
  tool: string;
  status: ToolStatus;
  message: string;
  data?: unknown;
}

/** What a tool's run() may return. Throwing counts as `failed`. */
export type ToolReturn = { status: 'ok'; data?: unknown; say: string } | { status: 'not_possible'; reason: string } | { status: 'denied'; reason: string };

export interface ToolCtx {
  signal: AbortSignal;
  actor: string;
  origin: 'user' | 'automation';
  callId?: string;
  /** The chat this call belongs to. Chats can run side by side. */
  sessionId?: string;
  /** A plain command nobody has to think about: no look afterwards. */
  quick?: boolean;
}

/**
 * `self` means the wrapped module already runs its own permission check
 * (browser bridge, desktop controller, capability installer), so the registry
 * must not prompt a second time.
 */
export type ToolRisk<A> = RiskLevel | 'self' | ((args: A) => RiskLevel);

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  /** snake_case, valid as an OpenAI/Anthropic function name. */
  name: string;
  /** One line the model always sees. */
  summary: string;
  /** The question to the user, when the summary would not say what is at stake. */
  asks?: (args: never) => string;
  /** When to use it, when not to, edge cases. Sent with every rejection. */
  doc: string;
  args: S;
  /** Reads what a careless model meant, before it is checked. */
  mend?: (raw: unknown) => unknown;
  /** At least two; each must pass `args`. Enforced by tests. */
  examples: { say: string; call: z.input<S> }[];
  risk: ToolRisk<z.output<S>>;
  timeoutMs?: number;
  /** Override the JSON Schema sent to the model (used for MCP tools that bring their own). */
  jsonSchema?: Record<string, unknown>;
  run(args: z.output<S>, ctx: ToolCtx): Promise<ToolReturn>;
}

export function defineTool<S extends z.ZodType>(def: ToolDef<S>): ToolDef<S> {
  return def;
}

export const ok = (say: string, data?: unknown): ToolReturn => ({ status: 'ok', say, data });
export const notPossible = (reason: string): ToolReturn => ({ status: 'not_possible', reason });
export const deniedBy = (reason: string): ToolReturn => ({ status: 'denied', reason });
