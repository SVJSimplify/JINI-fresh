import { wrapLanguageModel, type LanguageModel } from 'ai';

/**
 * Lets work in the background share a model with the conversation. The conversation always goes first,
 * and when a free service says "too many", the work waits and goes on instead of failing.
 */
const MAX_POLITE_MS = 20000;
const MAX_COOL_MS = 15 * 60000;
const GIVE_UP_MS = 3 * 3600000;

export class ModelGate {
  private talking = 0;
  private coolUntil = 0;
  private hits = 0;
  /** Told when the work has to wait for the service, and when it goes on. */
  onWait?: (until: number | undefined) => void;

  constructor(private readonly tick = 250) {}

  talk(): () => void {
    this.talking++;
    let over = false;
    return () => {
      if (!over) this.talking--;
      over = true;
    };
  }

  get coolingUntil(): number | undefined {
    return this.coolUntil > Date.now() ? this.coolUntil : undefined;
  }

  /** The conversation may have been refused too. Then the work should not make it worse. */
  refused(e: unknown): boolean {
    if (!isLimit(e)) return false;
    const headers = headersOf(e);
    const after = Number(headers['retry-after'] ?? headers['Retry-After']);
    this.hits++;
    const ms = Number.isFinite(after) && after > 0 ? after * 1000 : 20000 * 2 ** Math.min(6, this.hits - 1);
    this.coolUntil = Math.max(this.coolUntil, Date.now() + Math.min(MAX_COOL_MS, ms));
    return true;
  }

  async wait(signal?: AbortSignal): Promise<void> {
    const polite = Date.now() + MAX_POLITE_MS;
    let told = false;
    try {
      while (!signal?.aborted && ((this.talking > 0 && Date.now() < polite) || Date.now() < this.coolUntil)) {
        if (!told && Date.now() < this.coolUntil) {
          told = true;
          this.onWait?.(this.coolUntil);
        }
        await new Promise((r) => setTimeout(r, Math.min(this.tick, 1000)));
      }
    } finally {
      if (told) this.onWait?.(undefined);
    }
    if (signal?.aborted) throw signal.reason ?? new Error('cancelled');
  }

  /**
   * One model out of several: whoever does not answer in time, or cannot, is passed over for the next.
   * Free services stall now and then, and the one that worked last is asked first.
   */
  static chain(models: LanguageModel[], ms = 40000, lastMs = ms * 3): LanguageModel {
    const all = models.filter((m): m is Exclude<LanguageModel, string> => typeof m !== 'string');
    if (!all.length || all.length !== models.length) return models[0]!;
    let best = 0;
    type M = { doGenerate(o: object): PromiseLike<unknown> };
    return wrapLanguageModel({
      model: all[0] as Parameters<typeof wrapLanguageModel>[0]['model'],
      middleware: {
        wrapGenerate: async ({ params }) => {
          let last: unknown;
          let limit: unknown;
          for (let i = 0; i < all.length; i++) {
            const at = (best + i) % all.length;
            const stop = new AbortController();
            const t = setTimeout(() => stop.abort(Object.assign(new Error('the language model stopped responding'), { stalled: true })), i < all.length - 1 ? ms : lastMs);
            try {
              const r = await (all[at] as unknown as M).doGenerate({ ...params, abortSignal: AbortSignal.any([stop.signal, ...(params.abortSignal ? [params.abortSignal] : [])]) });
              best = at;
              return r as never;
            } catch (e) {
              last = e;
              if (isLimit(e)) limit = e;
              if (params.abortSignal?.aborted) throw e;
            } finally {
              clearTimeout(t);
            }
          }
          // A limit passes by itself, so whoever can wait should hear about that one.
          throw limit ?? last;
        }
      }
    });
  }

  /** The same model, for work that can wait. */
  wrap(model: LanguageModel): LanguageModel {
    if (typeof model === 'string') return model;
    const patient = async <T>(call: () => PromiseLike<T>, signal?: AbortSignal): Promise<T> => {
      const until = Date.now() + GIVE_UP_MS;
      for (;;) {
        await this.wait(signal);
        try {
          const r = await call();
          this.hits = 0;
          return r;
        } catch (e) {
          if (signal?.aborted || Date.now() > until || !this.refused(e)) throw e;
        }
      }
    };
    return wrapLanguageModel({
      model: model as Parameters<typeof wrapLanguageModel>[0]['model'],
      middleware: {
        wrapGenerate: ({ doGenerate, params }) => patient(doGenerate, params.abortSignal),
        wrapStream: ({ doStream, params }) => patient(doStream, params.abortSignal)
      }
    });
  }
}

type Err = { statusCode?: number; message?: string; responseHeaders?: Record<string, string>; lastError?: unknown; cause?: unknown } | undefined;

function* chain(e: unknown): Generator<NonNullable<Err>> {
  let x = e as Err;
  for (let i = 0; x && typeof x === 'object' && i < 5; i++) {
    yield x;
    x = (x.lastError ?? x.cause) as Err;
  }
}

export function isLimit(e: unknown): boolean {
  for (const x of chain(e)) if (x.statusCode === 429 || /\b429\b|rate.?limit|too many requests|quota|overloaded|come back later|sign up for free/i.test(String(x.message ?? ''))) return true;
  return false;
}

function headersOf(e: unknown): Record<string, string> {
  for (const x of chain(e)) if (x.responseHeaders) return x.responseHeaders;
  return {};
}
