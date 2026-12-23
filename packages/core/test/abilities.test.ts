import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { abilityPage, gaveUp } from '../src/abilities.js';
import { Jini } from '../src/orchestrator.js';
import { AppProblem } from '../src/freefall.js';
import { tabIn, userBrowserTool } from '../src/user-browser.js';
import { ok, type ToolDef } from '../src/tools/types.js';
import { z } from 'zod/v4';

const usage: never = { inputTokens: { total: 1 }, outputTokens: { total: 1 } } as never;
const say = (t: string) => ({ content: [{ type: 'text', text: t }], finishReason: { unified: 'stop' }, usage, warnings: [] }) as never;
const call = (n: string, a: unknown) => ({ content: [{ type: 'tool-call', toolCallId: `c${Math.random()}`, toolName: n, input: JSON.stringify(a) }], finishReason: { unified: 'tool-calls' }, usage, warnings: [] }) as never;

describe('Jini knows what it can do', () => {
  const has = (n: string) => ['use_browser', 'take_photo', 'schedule_task', 'look_at_app'].includes(n);
  it('lists only what is really there', () => {
    const p = abilityPage(has);
    expect(p).toContain('Edge');
    expect(p).toContain('photo');
    expect(p).not.toContain('Play songs');
  });
  it('catches giving up without trying, and nothing else', () => {
    expect(gaveUp("I can't access your browser.", 'what is open in Edge?', 0, has)).toContain('use_browser');
    expect(gaveUp("As an AI, I don't have access to a camera.", 'take a photo of me', 0, has)).toContain('take_photo');
    expect(gaveUp('I’m unable to set reminders.', 'remind me at 5', 0, has)).toContain('schedule_task');
    // Tried, not on the list, or not giving up at all.
    expect(gaveUp("I can't reach Edge.", 'what is open in Edge?', 1, has)).toBeUndefined();
    expect(gaveUp("I can't play that.", 'play a song', 0, has)).toBeUndefined();
    expect(gaveUp('You can do that in Settings.', 'open Edge', 0, has)).toBeUndefined();
    expect(gaveUp("I can't tell you which one is better.", 'which name is nicer?', 0, has)).toBeUndefined();
  });
  it('gets the model to try before the user sees a no', async () => {
    const steps = [say("Sorry, I can't set reminders."), call('schedule_task', { name: 'Call mum', when: 'every day at 9:00', action: 'notify', message: 'Call mum' }), say('Done, every day at 9.')];
    const seen: string[] = [];
    const j = new Jini({ dbPath: ':memory:', env: {}, approver: async () => ({ approved: true }), model: new MockLanguageModelV4({ doGenerate: async (o: unknown) => (seen.push(JSON.stringify((o as { prompt: unknown }).prompt)), steps.shift() ?? say('ok')) }) } as never);
    const r = await j.handle('remind me to call mum every day at 9');
    expect(seen[1]).toContain('You said you cannot, without trying');
    expect(r.reply).not.toContain("can't");
    j.close();
  });
});

describe("the user's own browser", () => {
  const make = (open: { exe: string; app: string }[], asked = '') => {
    const did: unknown[] = [];
    const tool = (name: string, answer: string) => ({ name, args: z.object({ app: z.string().default(''), url: z.string().optional(), steps: z.array(z.any()).optional() }).passthrough(), run: async (a: unknown) => (did.push([name, a]), ok(answer)) }) as unknown as ToolDef;
    const t = userBrowserTool({
      ff: { call: async () => open.map((w) => ({ ...w, pid: 1, title: 'x' })) as never },
      look: tool('look', '[3] tab "Inbox (4) - Gmail" (selected)\n[4] tab "Goa trip - Google Docs"\n[9] button "Send"'),
      use: tool('use', 'done'),
      open: tool('open', 'Opened.'),
      usual: () => 'edge',
      installed: () => ['edge', 'chrome'],
      asked: () => asked
    });
    return { did, run: async (a: object) => t.run(t.args.parse(a) as never, { signal: new AbortController().signal, actor: 'jini', origin: 'user' } as never) as Promise<{ status: string; say: string }> };
  };
  it('works in the one in front, or in the one the user named', async () => {
    const two = [{ exe: 'chrome', app: 'Chrome' }, { exe: 'msedge', app: 'Edge' }];
    const a = make(two);
    await a.run({ do: 'read' });
    expect(a.did).toEqual([['look', { app: 'Chrome' }]]);
    const b = make(two, 'what is open in my Edge');
    await b.run({ do: 'read' });
    expect(b.did).toEqual([['look', { app: 'Edge' }]]);
  });
  it('finds a tab by a few words of its title', async () => {
    expect(tabIn('[3] tab "Inbox (4) - Gmail"\n[4] tab "Goa trip - Google Docs"', 'goa docs')).toBe(4);
    expect(tabIn('[3] tab "Inbox"', 'spotify')).toBeUndefined();
    const a = make([{ exe: 'msedge', app: 'Edge' }]);
    await a.run({ do: 'switch_tab', tab: 'Goa trip' });
    expect(a.did.at(-1)).toEqual(['use', { app: 'Edge', steps: [{ do: 'click', on: 4 }] }]);
  });
  it('opens an address and reads it, and says when nothing is open', async () => {
    const a = make([{ exe: 'msedge', app: 'Edge' }]);
    const r = await a.run({ do: 'go', url: 'outlook.com' });
    expect(a.did.map((x) => (x as string[])[0])).toEqual(['open', 'look']);
    expect(r.say).toContain('Inbox');
    expect(JSON.stringify(await make([]).run({ do: 'read' }))).toContain('Edge has no open window');
  });
});
void AppProblem;
