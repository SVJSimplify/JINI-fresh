import { z } from 'zod/v4';
import { maskKey } from './llm.js';
import type { PermissionBroker } from './permissions.js';
import type { Store } from './store.js';
import { deniedBy, defineTool, notPossible, ok, type ToolDef } from './tools/types.js';
import type { Workshop } from './workshop.js';

/**
 * Tripo makes one finished, painted 3D shape out of a sentence. It is an extra: what Jini builds from parts costs
 * nothing and can be pulled apart, this costs credits on the user's own account and is good at living things.
 */
const API = 'https://openapi.tripo3d.com/v3';
const MODEL = 'v3.1-20260211';
export const KEY_PAGE = 'https://developers.tripo3d.com/en/keys';
const LIMIT = 80 * 1024 * 1024;
const OVER: Record<string, string> = { failed: 'Tripo could not make it.', cancelled: 'It was cancelled at Tripo.', banned: 'Tripo does not make that.', expired: 'It took too long at Tripo.' };

export interface SculptStatus {
  on: boolean;
  key: string;
  keyUrl: string;
  /** Credits left, when Tripo said so. */
  credits?: number;
}
interface Task {
  task_id: string;
  status: string;
  progress?: number;
  error_message?: string;
  output?: { model_url?: string };
}
export interface SculptDeps {
  store: Store;
  workshop: Pick<Workshop, 'bring' | 'judge'>;
  broker: Pick<PermissionBroker, 'request'>;
  onChange(): void;
  fetch?: typeof fetch;
  /** Between two looks at how far it is. */
  every?: number;
}

/** What went wrong, in words. Tripo's own numbers mean nothing to a user. */
function why(status: number, code?: number, message = ''): string {
  if (code === 2010) return 'Your Tripo account has no credits left.';
  if (status === 401 || code === 2 || code === 1002) return 'Tripo did not accept that key. Copy it again, complete and without spaces.';
  if (code === 2008) return 'Tripo does not make that. Say it differently.';
  if (code === 2000 || status === 429) return 'Tripo is busy with other models of yours. Try again in a minute.';
  if (code === 2015) return 'Tripo no longer has the model that Jini asks for. Jini needs an update.';
  if (status >= 500) return 'Tripo has a problem of its own right now. Try again later.';
  return `Tripo answered with a problem${message ? `: ${message.slice(0, 160)}` : '.'}`;
}

export class Sculptor {
  private credits?: number;
  constructor(private readonly d: SculptDeps) {}

  private key(): string {
    return this.d.store.getSetting<string>('sculpt.tripo') ?? '';
  }

  private async ask<T>(path: string, key: string, signal: AbortSignal, body?: unknown): Promise<T> {
    let r: Response;
    try {
      r = await (this.d.fetch ?? fetch)(`${API}${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
    } catch (e) {
      if (signal.aborted) throw e;
      throw new Error('I could not reach Tripo. Is this PC online?');
    }
    const j = (await r.json().catch(() => ({}))) as { code?: number; message?: string; data?: T };
    if (!r.ok || j.code !== 0 || !j.data) throw new Error(why(r.status, j.code, j.message));
    return j.data;
  }

  status(): SculptStatus {
    const key = this.key();
    return { on: !!key, key: maskKey(key), keyUrl: KEY_PAGE, ...(this.credits === undefined ? {} : { credits: this.credits }) };
  }

  /** Tried out before it is kept. Asking for the balance costs nothing. */
  async connect(key: string): Promise<SculptStatus> {
    const k = key.trim();
    if (!/^[\x21-\x7e]{8,300}$/.test(k)) throw new Error('That does not look like a Tripo key. Copy it again, complete and without spaces.');
    this.credits = (await this.ask<{ balance: number }>('/account/balance', k, new AbortController().signal)).balance;
    this.d.store.setSetting('sculpt.tripo', k);
    this.d.onChange();
    return this.status();
  }
  forget(): SculptStatus {
    this.d.store.setSetting('sculpt.tripo', '');
    this.credits = undefined;
    this.d.onChange();
    return this.status();
  }

  /** The finished file. What was ordered is never ordered a second time by itself: each time costs. */
  private async make(prompt: string, signal: AbortSignal): Promise<Uint8Array> {
    const key = this.key();
    const { task_id } = await this.ask<Task>('/generation/text-to-model', key, signal, { prompt, model: MODEL, texture: true, pbr: true });
    const until = Date.now() + 9 * 60000;
    let missed = 0;
    for (;;) {
      await new Promise((r) => setTimeout(r, this.d.every ?? 3000));
      signal.throwIfAborted();
      if (Date.now() > until) throw new Error('Tripo has not finished after nine minutes. It may still turn up on your account there.');
      let t: Task;
      try {
        t = await this.ask<Task>(`/tasks/${encodeURIComponent(task_id)}`, key, signal);
        missed = 0;
      } catch (e) {
        // It goes on working there while the connection here is gone for a moment.
        if (signal.aborted || ++missed > 5) throw e;
        continue;
      }
      if (OVER[t.status]) throw new Error(`${OVER[t.status]}${t.error_message ? ` It said: ${t.error_message.slice(0, 160)}` : ''}`);
      if (t.status !== 'success') continue;
      const url = t.output?.model_url ?? '';
      if (!/^https:\/\//i.test(url)) throw new Error('Tripo finished, but sent no file.');
      // The file lies somewhere else, and the key has no business there.
      const r = await (this.d.fetch ?? fetch)(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]) });
      if (!r.ok) throw new Error('Tripo finished, but the file did not arrive.');
      if (Number(r.headers.get('content-length') ?? 0) > LIMIT) throw new Error('The file from Tripo is over 80 MB, which is too much for the workshop.');
      return new Uint8Array(await r.arrayBuffer());
    }
  }

  tool(): ToolDef {
    return defineTool({
      name: 'sculpt_3d',
      summary: 'Have Tripo sculpt one finished 3D shape with painted surfaces, for the workshop. Costs credits on the user’s own Tripo account.',
      doc: 'Only when the user asks for Tripo or for a sculpted model, or wants an animal, a person or another soft, living shape and Tripo is connected. For machines, buildings and everything that should come apart, use build_3d, which costs nothing. prompt describes the shape, the materials and the style in English. It takes one to a few minutes. Order once: every try costs. The result is one piece, so change_3d cannot change it.',
      args: z.object({ name: z.string().trim().min(1).max(60), prompt: z.string().trim().min(3).max(1000) }).strict(),
      examples: [{ say: 'sculpt me a dragon', call: { name: 'Dragon', prompt: 'A small green dragon sitting upright, folded leathery wings, detailed scales, amber eyes, realistic, neutral pose' } }, { say: 'have Tripo make my cat, a fat orange one', call: { name: 'Orange cat', prompt: 'A chubby orange tabby cat sitting, tail around its paws, short fur, green eyes, realistic' } }],
      risk: 'automatic',
      timeoutMs: 660000,
      run: async ({ name, prompt }, ctx) => {
        if (!this.key()) return notPossible('Tripo is not connected. The user can connect it in the Workshop, under Models. Offer that, or build it from parts with build_3d.');
        const a = await this.d.broker.request({ type: 'sculpt.make', description: `Have Tripo make a 3D model\n${prompt}\nThis uses credits on your Tripo account.`, params: { prompt }, scopes: [{ key: 'sculpt tripo', label: 'making models with Tripo, which costs credits each time' }] }, ctx.actor, 'controlled', name);
        if (!a.approved) return deniedBy(`It was not made: ${a.reason}`);
        try {
          const k = this.d.workshop.bring(name, await this.make(prompt, ctx.signal), prompt.slice(0, 200));
          return ok(`Tripo made "${k.name}". It is in the workshop, and the user sees it.${await this.d.workshop.judge(k, prompt, ctx.signal)}`, { id: k.id });
        } catch (e) {
          if (ctx.signal.aborted) throw e;
          return notPossible((e as Error).message);
        }
      }
    }) as ToolDef;
  }
}
