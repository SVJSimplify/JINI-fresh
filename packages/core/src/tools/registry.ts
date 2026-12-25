import { jsonSchema, tool, type ToolSet } from 'ai';
import { z } from 'zod/v4';
import type { RiskLevel } from '../contracts.js';
import { asking, ruleFor, type PermissionBroker } from '../permissions.js';
import type { ToolOutputStore } from './output-store.js';
import type { ToolCtx, ToolDef, ToolOutcome } from './types.js';

/** What "always allow" covers for Jini's own tools, in words. */
const LABEL: Record<string, string> = { remove_agent: 'deleting any of your agents', schedule_task: 'setting up work that runs by itself', forget: 'forgetting things about you', read_webpage: 'reading pages on your own network' };

const NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_DATA_CHARS = 8000;

export interface ToolCatalogEntry {
  name: string;
  summary: string;
  doc: string;
  risk: RiskLevel | 'self' | 'depends';
  examples: { say: string; call: unknown }[];
  parameters: Record<string, unknown>;
}

export interface ToolHooks {
  /** Return an outcome to stop the call before it runs (e.g. a repeated-call guard). */
  beforeCall?(name: string, args: unknown): ToolOutcome | undefined | Promise<ToolOutcome | undefined>;
  onStart?(name: string, args: unknown, callId?: string): void;
  onFinish?(outcome: ToolOutcome, callId?: string): void;
}

type Broker = Pick<PermissionBroker, 'request' | 'audit'> & Partial<Pick<PermissionBroker, 'waiting' | 'rules'>>;

function schemaOf(def: ToolDef): Record<string, unknown> {
  if (def.jsonSchema) return def.jsonSchema;
  const { $schema: _drop, ...rest } = z.toJSONSchema(def.args, { target: 'draft-7', io: 'input' }) as Record<string, unknown>;
  return rest;
}

function clip(v: unknown): unknown {
  if (v === undefined) return undefined;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s === undefined || s.length <= MAX_DATA_CHARS) return v;
  return `${s.slice(0, MAX_DATA_CHARS)}… [truncated ${s.length - MAX_DATA_CHARS} chars]`;
}

/** Time the user takes to answer a question is not the tool's time. */
function withTimeout<T>(p: Promise<T>, ms: number, signal: AbortSignal, asking?: () => boolean): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let t: NodeJS.Timeout;
    const arm = () => (t = setTimeout(() => (asking?.() ? arm() : reject(new Error(`timed out after ${Math.round(ms / 1000)}s`))), ms));
    arm();
    const onAbort = () => reject(new Error('cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => {
      clearTimeout(t);
      signal.removeEventListener('abort', onAbort);
    });
  });
}

/**
 * Single source of truth for what Jini can do. Every call goes through `call()`:
 * lookup -> schema check (with the tool's doc on failure) -> permission -> run with timeout -> typed outcome.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDef>();

  /** Told of every call that is over, whoever made it. */
  after?: (name: string, args: unknown, o: ToolOutcome) => void;

  constructor(
    private readonly broker: Broker,
    private readonly outputs?: ToolOutputStore
  ) {}

  /** Goes up with every new tool. */
  version = 0;

  register(def: ToolDef): void {
    if (!NAME_RE.test(def.name)) throw new Error(`invalid tool name "${def.name}"`);
    if (this.tools.has(def.name)) throw new Error(`duplicate tool "${def.name}"`);
    this.tools.set(def.name, def);
    this.version++;
  }

  registerAll(defs: ToolDef[]): void {
    for (const d of defs) this.register(d);
  }

  unregisterWhere(pred: (name: string) => boolean): void {
    for (const n of [...this.tools.keys()]) if (pred(n)) this.tools.delete(n);
  }

  get(name: string): ToolDef | undefined {
    return this.tools.get(name);
  }

  names(): string[] {
    return [...this.tools.keys()].sort();
  }

  catalog(): ToolCatalogEntry[] {
    return this.names().map((n) => {
      const d = this.tools.get(n)!;
      return {
        name: d.name,
        summary: d.summary,
        doc: d.doc,
        risk: typeof d.risk === 'function' ? 'depends' : d.risk,
        examples: d.examples,
        parameters: schemaOf(d)
      };
    });
  }

  private usage(d: ToolDef): string {
    const ex = d.examples[0];
    return `${d.doc}${ex ? `\nExample: ${JSON.stringify(ex.call)}` : ''}`;
  }

  async call(name: string, raw: unknown, ctx: ToolCtx, hooks: ToolHooks = {}): Promise<ToolOutcome> {
    hooks.onStart?.(name, raw, ctx.callId);
    const finish = (o: ToolOutcome): ToolOutcome => {
      const keepWhole = !this.outputs || name === 'result_query';
      const out = { ...o, data: keepWhole ? clip(o.data) : this.outputs!.offload(name, o.data) };
      hooks.onFinish?.(out, ctx.callId);
      this.after?.(name, raw, out);
      return out;
    };

    const blocked = await hooks.beforeCall?.(name, raw);
    if (blocked) return finish(blocked);

    const def = this.tools.get(name);
    if (!def) return finish({ tool: name, status: 'unknown_tool', message: `No tool named "${name}". Available: ${this.names().join(', ')}` });

    const parsed = def.args.safeParse(def.mend ? def.mend(raw ?? {}) : (raw ?? {}));
    if (!parsed.success) {
      return finish({ tool: name, status: 'rejected_args', message: `Invalid arguments: ${z.prettifyError(parsed.error)}\nHow to use ${name}: ${this.usage(def)}` });
    }
    const args = parsed.data;

    if (ruleFor(this.broker.rules?.() ?? [], name, args)?.effect === 'deny') return finish({ tool: name, status: 'denied', message: 'Not allowed: blocked by your rule' });

    if (def.risk !== 'self') {
      const risk = typeof def.risk === 'function' ? def.risk(args) : def.risk;
      const decision = await asking.run(ctx.signal, () => this.broker.request({ type: name, description: (def.asks?.(args as never) ?? `${def.summary} ${JSON.stringify(args)}`).slice(0, 500), params: args as Record<string, unknown>, label: LABEL[name] ?? (/^mcp_/.test(name) ? `“${name.replace(/^mcp_[^_]+_/, '').replace(/_/g, ' ')}” in ${name.split('_')[1]}` : `this: ${def.summary.replace(/\.$/, '').slice(0, 90)}`) }, ctx.actor, risk, def.summary));
      if (!decision.approved) return finish({ tool: name, status: 'denied', message: `Not allowed: ${decision.reason}` });
    }

    try {
      const r = await withTimeout(asking.run(ctx.signal, () => def.run(args, ctx)), def.timeoutMs ?? 60000, ctx.signal, () => (this.broker.waiting?.(ctx.actor).length ?? 0) > 0);
      if (r.status === 'ok') {
        // The first line says what happened. The rest can be the contents of an app, which does not belong in a log.
        this.broker.audit(ctx.actor, name, 'automatic', 'executed', r.say.split('\n')[0]!);
        return finish({ tool: name, status: 'ok', message: r.say, data: r.data });
      }
      return finish({ tool: name, status: r.status, message: r.reason });
    } catch (err) {
      const message = (err as Error).message || String(err);
      this.broker.audit(ctx.actor, name, 'controlled', 'failed', message);
      return finish({ tool: name, status: 'failed', message });
    }
  }

  /**
   * Expose the registry to the AI SDK. The SDK sees each tool's JSON Schema but does not
   * validate: validation happens in `call()` so the model always gets our doc on a mistake.
   */
  toAiTools(ctx: ToolCtx, hooks: ToolHooks = {}): ToolSet {
    const set: ToolSet = {};
    for (const d of this.tools.values()) {
      set[d.name] = tool({
        description: `${d.summary}\n\n${d.doc}`,
        inputSchema: jsonSchema<unknown>(schemaOf(d) as Parameters<typeof jsonSchema>[0]),
        execute: (input: unknown, opts: { toolCallId: string; abortSignal?: AbortSignal }) =>
          this.call(d.name, input, { ...ctx, signal: opts.abortSignal ?? ctx.signal, callId: opts.toolCallId }, hooks)
      });
    }
    return set;
  }
}
