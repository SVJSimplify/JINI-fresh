import { z } from 'zod/v4';
import type { FreefallBridge } from './freefall.js';
import { normalizeUrl } from './tools/builtin.js';
import { defineTool, notPossible, ok, type ToolCtx, type ToolDef, type ToolReturn } from './tools/types.js';
import { LABEL, type BrowserName, type OpenWindow } from './web.js';

/**
 * The browser the person already uses, with their tabs and sign-ins, as one tool. There is no extension and no
 * special mode: pages are read and used the way Windows offers them to screen readers. Reading and acting go
 * through the same app control, and so the same questions, as every other app.
 */
const EXE: Record<BrowserName, string> = { edge: 'msedge', chrome: 'chrome', brave: 'brave', firefox: 'firefox' };
const NAMES = ['edge', 'chrome', 'brave', 'firefox'] as const;

export interface UserBrowserDeps {
  ff: Pick<FreefallBridge, 'call'>;
  look: ToolDef;
  use: ToolDef;
  open: ToolDef;
  /** The browser links open in, when Windows says. */
  usual(): BrowserName | undefined;
  installed(): BrowserName[];
  /** What the user had asked for, word for word, when that is known. */
  asked?(actor: string): string | undefined;
}

const said = (r: ToolReturn) => (typeof r === 'string' ? r : 'say' in r ? r.say : r.reason);
const worked = (r: ToolReturn) => typeof r === 'string' || r.status === 'ok';

/** The tab somebody means, from what the window reads as: "[12] tab "Inbox (3) - Gmail"". */
export function tabIn(text: string, want: string): number | undefined {
  const words = want.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  let best: { n: number; hits: number } | undefined;
  for (const m of text.matchAll(/^\s*\[(\d+)\] tab "(.*?)"/gm)) {
    const name = m[2]!.toLowerCase();
    const hits = words.filter((w) => name.includes(w)).length;
    if (hits && (!best || hits > best.hits)) best = { n: Number(m[1]), hits };
  }
  return best && best.hits * 2 >= words.length ? best.n : undefined;
}

export function userBrowserTool(d: UserBrowserDeps): ToolDef {
  const step = (d.use.args as unknown as { shape: { steps: z.ZodType } }).shape.steps;
  const windows = (signal: AbortSignal) => d.ff.call<OpenWindow[]>('windows', {}, signal);
  /** The window to work in: the browser that was named, else the one in front, else the usual one. */
  const which = async (named: BrowserName | undefined, ctx: ToolCtx): Promise<{ b: BrowserName; app?: string }> => {
    const words = new Set([...(d.asked?.(ctx.actor) ?? '').matchAll(/\b(edge|chrome|brave|firefox)\b/gi)].map((m) => m[1]!.toLowerCase() as BrowserName));
    const want = named ?? (words.size === 1 ? [...words][0] : undefined);
    const open = (await windows(ctx.signal)).filter((w) => (want ? w.exe === EXE[want] : Object.values(EXE).includes(w.exe)));
    const w = open[0];
    const b = w ? NAMES.find((n) => EXE[n] === w.exe)! : (want ?? d.usual() ?? d.installed()[0] ?? 'edge');
    return { b, app: w?.app };
  };
  return defineTool({
    name: 'use_browser',
    summary: "Work in the user's own browser window (Edge, Chrome, Brave or Firefox) with their tabs and sign-ins: read the page, go to a site, switch tabs, click and type.",
    doc: 'This is how you see and use what the user has open in Edge or another browser. No extension is needed. do "read": the page and tabs as numbered text (find searches it). do "go": open an address in a new tab and read it. do "act": steps on that page, numbered as in the last read. do "switch_tab": tab is words from its title. do "back", "reload", "close_tab". Leave browser out unless the user names one. For work the user need not see, web_open is better.',
    args: z
      .object({
        do: z.enum(['read', 'go', 'act', 'switch_tab', 'back', 'reload', 'close_tab']),
        url: z.string().max(2048).optional().describe('For go'),
        steps: step.optional().describe('For act: the same steps as use_app'),
        tab: z.string().max(200).optional().describe('For switch_tab'),
        find: z.string().max(80).optional(),
        item: z.number().int().positive().optional().describe('For read: the whole text of one numbered item'),
        browser: z.enum(NAMES).optional().describe('Only when the user names a browser')
      })
      .strict(),
    examples: [
      { say: 'what does this page say', call: { do: 'read' } },
      { say: 'open my mail in Edge', call: { do: 'go', url: 'outlook.com', browser: 'edge' } },
      { say: 'search for shoes on the page that is open', call: { do: 'act', steps: [{ do: 'type', on: 7, text: 'shoes' }, { do: 'keys', keys: 'enter' }] } }
    ],
    risk: 'self',
    timeoutMs: 330000,
    async run(a, ctx) {
      const at = await which(a.browser, ctx);
      const look = async (app: string, more: object = {}): Promise<ToolReturn> => d.look.run({ app, ...more } as never, ctx);
      const act = async (app: string, steps: unknown): Promise<ToolReturn> => d.use.run(d.use.args.parse({ app, steps }) as never, ctx);
      if (a.do === 'go') {
        if (!a.url) return notPossible('Say which address.');
        const r = await d.open.run({ url: normalizeUrl(a.url), ...(a.browser || at.app ? { browser: at.b } : {}) } as never, ctx);
        if (!worked(r)) return r;
        const now = await which(a.browser, ctx);
        if (!now.app) return r;
        const page = await look(now.app);
        return worked(page) ? ok(`${said(r)}\n${said(page)}`) : r;
      }
      if (!at.app) return notPossible(`${LABEL[at.b]} has no open window. Use do "go" with an address to open one.`);
      if (a.do === 'read') return look(at.app, { ...(a.find ? { find: a.find } : {}), ...(a.item ? { read: a.item } : {}) });
      if (a.do === 'act') return a.steps ? act(at.app, a.steps) : notPossible('Say which steps.');
      if (a.do === 'switch_tab') {
        if (!a.tab) return notPossible('Say which tab.');
        const r = await look(at.app, { find: 'tab' });
        const n = tabIn(said(r), a.tab) ?? tabIn(said(await look(at.app)), a.tab);
        if (!n) return notPossible(`No open tab fits "${a.tab}". ${said(r).slice(0, 1500)}`);
        return act(at.app, [{ do: 'click', on: n }]);
      }
      return act(at.app, [{ do: 'keys', keys: { back: 'alt+left', reload: 'f5', close_tab: 'ctrl+w' }[a.do] }]);
    }
  }) as unknown as ToolDef;
}
