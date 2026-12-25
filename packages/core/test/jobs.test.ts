import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod/v4';
import { folderIn, isAway, savedFiles, Turnstile, verdict } from '../src/background.js';
import { ModelGate } from '../src/gate.js';
import { Jini, newsText, type JiniOptions } from '../src/orchestrator.js';
import { goesOn, mayNeedPlan, readPlan, ready } from '../src/plan.js';
import { spoken } from '../src/voice.js';
import type { JiniEvent } from '../src/contracts.js';

/** It says that work goes on by itself, and that one will hear about it. */
const TAKEN = /tell you (when|as soon)/;
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
type Out = string | { tool: string; args: object };
type Ask = { system: string; user: string; all: string; tools: string[] };
type Who = 'plan' | 'step' | 'check' | 'chat' | 'helper';

const PLAN = JSON.stringify({ simple: false, goal: 'Find a cheap flight to Goa', steps: [{ do: 'Search flights to Goa', who: 'Jini' }, { do: 'Compare the three cheapest', who: 'Jini', after: [1] }], check: 'three flights with prices are listed' });
const MET = JSON.stringify({ met: true, evidence: 'Three flights with prices.', answer: 'I found three flights. The cheapest leaves at 6 am.' });
const BIG = 'Find the cheapest flights to Goa for Friday and then compare them';

const open: Jini[] = [];
afterEach(() => open.splice(0).forEach((j) => j.close()));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function setup(answer: (who: Who, a: Ask, n: number) => Out | Promise<Out>, o: JiniOptions = {}) {
  const asked: { who: Who; a: Ask }[] = [];
  const count: Partial<Record<Who, number>> = {};
  const model = new MockLanguageModelV4({
    doGenerate: (async (q: { prompt: { role: string; content: unknown }[]; tools?: { name: string }[] }) => {
      const text = (c: unknown) => (typeof c === 'string' ? c : (c as { text?: string }[]).map((p) => p.text ?? JSON.stringify(p)).join('\n'));
      const system = q.prompt.filter((m) => m.role === 'system').map((m) => text(m.content)).join('\n');
      const a: Ask = { system, user: text(q.prompt.filter((m) => m.role === 'user').at(-1)?.content ?? ''), all: JSON.stringify(q.prompt), tools: (q.tools ?? []).map((t) => t.name) };
      const who: Who = system.startsWith('You break a request') ? 'plan' : system.startsWith('You look whether a job') ? 'check' : system.includes('one step of a bigger job') ? 'step' : system.includes('You are a helper working') ? 'helper' : 'chat';
      asked.push({ who, a });
      const r = await answer(who, a, (count[who] = (count[who] ?? 0) + 1));
      return { content: [typeof r === 'string' ? { type: 'text', text: r } : { type: 'tool-call', toolCallId: `c${asked.length}`, toolName: r.tool, input: JSON.stringify(r.args) }], finishReason: { unified: typeof r === 'string' ? 'stop' : 'tool-calls', raw: '' }, usage, warnings: [] };
    }) as never
  });
  const opened: string[] = [];
  const j = new Jini({ dbPath: ':memory:', env: {}, dataDir: mkdtempSync(join(tmpdir(), 'jini-job-')), model, approver: async () => true, launcher: async (t) => void opened.push(t), background: { quietMs: 30, detachMs: 150, planMs: 60 }, learnAfterMs: 1e9, ...o });
  open.push(j);
  const events: JiniEvent[] = [];
  j.onEvent((e) => events.push(e));
  const sid = j.currentSession().id;
  const said = () => j.sessions.messages(sid).filter((m) => m.role === 'assistant').map((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(''));
  return { j, asked, events, sid, said, opened };
}
const normal = (who: Who, _a: Ask, n: number): Out => (who === 'plan' ? PLAN : who === 'check' ? MET : who === 'step' ? (n === 1 ? 'AirX 6 am 3,100; BlueJet 9 am 3,400; SkyOne 4 pm 3,900' : 'AirX is the cheapest.') : 'Sunny, 31 degrees.');

describe('plans', () => {
  it('only bigger requests ask for one, and "sure" never does', () => {
    for (const t of ['open spotify', 'Play Billie Jean by Michael Jackson', "what's the weather tomorrow?", 'sure', 'Yes please', 'ok, go ahead', 'thanks', 'remind me at 5 to call mom', 'who won the world cup in 2022']) expect(mayNeedPlan(t), t).toBe(false);
    for (const t of [BIG, 'Research the best laptops for college under 60000 and make a short list', 'Organise my trip to Jaipur: hotels, trains and things to do', 'compare HDFC and ICICI savings accounts and tell me which is better']) expect(mayNeedPlan(t), t).toBe(true);
    for (const t of ['Sure', 'yes', 'go ahead', 'continue']) expect(goesOn(t)).toBe(true);
    expect(goesOn('yes and also book a hotel')).toBe(false);
  });

  it('what a model writes is checked: filler goes, order holds, unknown workers become Jini, a last look is added', () => {
    const d = readPlan(`Sure! \`\`\`json\n${JSON.stringify({ goal: 'Trip', steps: [{ do: 'Understand the request' }, { do: '1. find hotels', who: 'scout', why: 'it does travel', after: [1, 9] }, { do: 'Compare prices', who: 'Nobody', after: [2] }, { do: 'compare prices' }, { do: 'Present the plan to the user' }], check: 'Check that a hotel is named' })}\n\`\`\``, 'x', [{ name: 'Scout', job: 'travel' }]);
    if (!d || d === 'broken') throw new Error('no plan');
    expect(d.steps.map((s) => [s.id, s.text, s.who, s.needs])).toEqual([['s1', 'Find hotels', 'Scout', []], ['s2', 'Compare prices', 'Jini', ['s1']], ['check', 'Check: a hotel is named', 'Jini', ['s1', 's2']]]);
    expect(d.steps[0]!.why).toBe('it does travel');
    expect(ready(d.steps).map((s) => s.id)).toEqual(['s1']);
    expect(readPlan('{"simple": true}', 'x', [])).toBeNull();
    expect(readPlan('{"simple": false, "steps": [{"do": "open Spotify"}]}', 'x', [])).toBeNull();
    expect(readPlan('no idea', 'x', [])).toBe('broken');
  });
});

describe('work in the background', () => {
  it('goes on when the last look finds something missing, and stops when it still is after a few tries', async () => {
    const missing = JSON.stringify({ met: false, evidence: 'The prices are missing.', answer: 'Two of three.' });
    const more = JSON.stringify({ goal: 'x', steps: [{ do: 'Look up the missing prices' }], check: 'flights with prices are listed' });
    const t = setup((who, a, n) => (who === 'check' ? (n === 1 ? missing : MET) : who === 'plan' && n > 1 ? more : normal(who, a, n)));
    await t.j.handle(BIG, { sessionId: t.sid });
    await expect.poll(() => t.j.jobs.list()[0]?.state, { timeout: 4000 }).toBe('done');
    expect(t.j.jobs.list()[0]!.steps.map((s) => s.text)).toContain('Look up the missing prices');
    expect(t.asked.filter((x) => x.who === 'plan')[1]!.a.all).toContain('The prices are missing.');
    const u = setup((who, a, n) => (who === 'check' ? missing : who === 'plan' && n > 1 ? more.replace('missing prices', `missing prices ${n}`) : normal(who, a, n)));
    await u.j.handle(BIG, { sessionId: u.sid });
    await expect.poll(() => u.j.jobs.list()[0]?.state, { timeout: 4000 }).toBe('partly');
    expect(u.asked.filter((x) => x.who === 'check').length).toBeLessThanOrEqual(6);
  });

  it('answers at once, does the steps, checks, and tells the result by itself', async () => {
    const t = setup(normal);
    const r = await t.j.handle(BIG);
    expect(r).toMatchObject({ reply: expect.stringMatching(TAKEN), job: 1 });
    await expect.poll(() => t.said().length).toBe(2);
    expect(t.said()[1]).toBe('**Done: Find a cheap flight to Goa**\n\nI found three flights. The cheapest leaves at 6 am.');
    const job = t.j.jobs.list(t.sid)[0]!;
    expect(job).toMatchObject({ state: 'done', told: true, evidence: 'Three flights with prices.' });
    expect(job.steps.map((s) => s.state)).toEqual(['done', 'done', 'done']);
    // The second step got what the first found; the chat was never filled with it.
    expect(t.asked.filter((x) => x.who === 'step')[1]!.a.user).toContain('BlueJet 9 am 3,400');
    expect(JSON.stringify(t.j.sessions.messages(t.sid))).not.toContain('BlueJet');
    expect(t.events.find((e) => e.type === 'message' && e.news)).toMatchObject({ spoken: expect.stringMatching(/^Done: Find a cheap flight/) });
    // The result can be found again from memory.
    expect(t.j.fabric.search('flight Goa').some((x) => x.kind === 'job')).toBe(true);
  });

  it('five ordinary messages are answered while a job runs, and nothing breaks into them', async () => {
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    const t = setup(async (who, a, n) => (who === 'step' && n === 1 ? (await held, 'AirX 3,100') : normal(who, a, n)));
    await t.j.handle(BIG);
    for (let i = 0; i < 5; i++) expect((await t.j.handle(`what's the weather in city ${i}?`)).reply).toBe('Sunny, 31 degrees.');
    expect(t.asked.filter((x) => x.who === "chat").at(-1)!.a.system).toContain('#1 Find a cheap flight to Goa [working');
    t.j.setTalking(true);
    go();
    await expect.poll(() => t.j.jobs.list(t.sid)[0]!.state).toBe('done');
    await wait(120);
    expect(t.said()).toHaveLength(6);
    t.j.setTalking(false);
    await expect.poll(() => t.said().length).toBe(7);
  });

  it('two jobs at once are told together', async () => {
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    const t = setup(async (who, a, n) => (who === 'step' ? (await held, 'found') : who === 'check' ? JSON.stringify({ met: true, evidence: 'e', answer: `answer ${n}` }) : normal(who, a, n)));
    await t.j.handle(BIG);
    await t.j.handle('Research the best phones under 20000 and make a short list');
    expect(t.j.jobs.open()).toHaveLength(2);
    t.j.setTalking(true);
    go();
    await expect.poll(() => t.j.jobs.open().length).toBe(0);
    t.j.setTalking(false);
    await expect.poll(() => t.said().length).toBe(3);
    expect(t.said()[2]).toMatch(/answer \d\n- .*answer \d/);
  });

  it('a change reaches the running job, and it plans again with it', async () => {
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    const t = setup(async (who, a, n) => {
      if (who === 'step' && n === 1) return await Promise.race([held.then(() => 'Friday flights'), wait(3000).then(() => 'late')]);
      if (who === 'plan' && n === 2) return PLAN.replace('Search flights to Goa', 'Search Saturday flights');
      if (who === 'chat') return a.all.includes('tool-result') ? 'Changed to Saturday.' : { tool: 'background_job', args: { do: 'tell', say: 'make it Saturday instead' } };
      return normal(who, a, n);
    });
    await t.j.handle(BIG);
    expect((await t.j.handle('make it Saturday instead')).reply).toBe('Changed to Saturday.');
    go();
    await expect.poll(() => t.j.jobs.list(t.sid)[0]!.state, { timeout: 4000 }).toBe('done');
    const job = t.j.jobs.list(t.sid)[0]!;
    expect(job.notes).toEqual(['make it Saturday instead']);
    expect(job.steps.map((s) => s.text)).toContain('Search Saturday flights');
    expect(t.asked.filter((x) => x.who === 'plan')[1]!.a.user).toContain('make it Saturday instead');
  });

  it('a step that fails is planned around, and what could not be done is said', async () => {
    const t = setup((who, a, n) => (who === 'step' && n === 1 ? 'I looked.\nFAILED: the site is down' : who === 'plan' && n === 2 ? JSON.stringify({ goal: 'x', steps: [{ do: 'Search another site' }, { do: 'Compare what it lists', after: [1] }], check: 'flights listed' }) : normal(who, a, n)));
    await t.j.handle(BIG);
    await expect.poll(() => t.said().length).toBe(2);
    const job = t.j.jobs.list(t.sid)[0]!;
    expect(job.steps.map((s) => [s.text, s.state, !!s.replaced])).toEqual([['Search flights to Goa', 'failed', true], ['Search another site', 'done', false], ['Compare what it lists', 'done', false], ['Check: flights listed', 'done', false]]);
    expect(job.state).toBe('done');
    const u = setup((who, a, n) => (who === 'step' ? 'FAILED: no network' : who === 'plan' && n > 1 ? 'nothing' : who === 'check' ? JSON.stringify({ met: false, evidence: 'Nothing was found.', answer: 'I could not find any flights, because there was no network.' }) : normal(who, a, n)));
    await u.j.handle(BIG);
    await expect.poll(() => u.said().length, { timeout: 4000 }).toBe(2);
    expect(u.said()[1]).toMatch(/^\*\*That didn't work: .*no network/s);
  });

  it('a question from a job is told, and the answer lets it go on', async () => {
    const t = setup((who, a, n) => (who === 'step' && n === 1 ? 'ASK: From Mumbai or Pune?' : who === 'chat' ? (a.all.includes('tool-result') ? 'OK, from Pune.' : { tool: 'background_job', args: { do: 'tell', job: 1, say: 'from Pune' } }) : normal(who, a, n)));
    await t.j.handle(BIG);
    await expect.poll(() => t.said().length).toBe(2);
    expect(t.said()[1]).toBe('About "Find a cheap flight to Goa":\n\nFrom Mumbai or Pune?');
    await t.j.handle('from Pune');
    await expect.poll(() => t.j.jobs.list(t.sid)[0]!.state).toBe('done');
    expect(t.asked.filter((x) => x.who === 'step')[1]!.a.user).toContain('Asked "From Mumbai or Pune?", the user said: from Pune');
  });

  it('stopping one stops only that one, and nothing more is said about it', async () => {
    const t = setup(async (who, a, n) => (who === 'step' ? (await wait(400), 'x') : normal(who, a, n)));
    await t.j.handle(BIG);
    await t.j.handle('Research the best phones under 20000 and make a short list');
    const [b, a] = t.j.jobs.open().reverse();
    expect(t.j.jobs.stop(a!.id)).toBe(true);
    expect(t.j.jobs.get(a!.id)).toMatchObject({ state: 'stopped' });
    expect(t.j.jobs.get(b!.id)!.state).toBe('working');
    await expect.poll(() => t.said().length, { timeout: 4000 }).toBe(3);
    expect(t.said()[2]).not.toContain('Stopped');
  });

  it('a slow planner does not keep the user waiting', async () => {
    const t = setup(async (who, a, n) => (who === 'plan' ? (await wait(300), PLAN) : normal(who, a, n)));
    const at = Date.now();
    expect((await t.j.handle(BIG)).reply).toMatch(TAKEN);
    expect(Date.now() - at).toBeLessThan(280);
    await expect.poll(() => t.said().length).toBe(2);
  });

  it('an ordinary answer that takes long moves to the background by itself', async () => {
    const t = setup(async (who, a, n) => (who === 'chat' && n === 1 ? { tool: 'open_url', args: { url: 'https://example.com' } } : who === 'chat' && a.user.includes('example') ? (await wait(500), 'The page is open.') : 'Hello!'));
    const r = await t.j.handle('open example.com for me');
    expect(r).toMatchObject({ reply: expect.stringMatching(TAKEN), job: 1 });
    expect((await t.j.handle('hi')).reply).toBe('Hello!');
    await expect.poll(() => t.said()).toEqual([expect.stringMatching(TAKEN), 'Hello!', 'The page is open.']);
    expect(t.j.jobs.list(t.sid)[0]).toMatchObject({ state: 'done', loose: true, steps: [{ tools: [{ tool: 'open_url', status: 'ok' }] }] });
  });

  it('after a restart: looking is done again, a step that may have changed something asks first', async () => {
    const db = join(mkdtempSync(join(tmpdir(), 'jini-re-')), 'j.db');
    const hang = (tool: Out) => async (who: Who, a: Ask, n: number): Promise<Out> => (who === 'step' ? (n === 1 ? tool : new Promise<never>(() => undefined)) : normal(who, a, n));
    for (const [tool, state] of [[{ tool: 'recall', args: { query: 'flights' } }, 'done'], [{ tool: 'remember', args: { subject: 'user', predicate: 'likes', object: 'tea' } }, 'done'], [{ tool: 'schedule_task', args: { task: 'Water the plants', schedule: { kind: 'daily', hour: 9, minute: 0 }, notify_only: true } }, 'waiting']] as const) {
      const t = setup(hang(tool), { dbPath: db });
      await t.j.handle(BIG);
      await expect.poll(() => t.j.jobs.open()[0]!.steps[0]!.tools[0]?.status).toBe('ok');
      const id = t.j.jobs.open()[0]!.id;
      open.splice(open.indexOf(t.j), 1);
      t.j.close();
      const u = setup(normal, { dbPath: db });
      await expect.poll(() => u.j.jobs.get(id)!.state).toBe(state);
      if (state === 'waiting') expect(u.j.jobs.get(id)!.waits).toContain('Should I do that step again');
      u.j.jobs.stop(id);
    }
  });

  it('in plan mode it only proposes, and starts on a yes', async () => {
    const t = setup(normal);
    t.j.store.setSetting('agent.mode', 'plan');
    const r = await t.j.handle(BIG);
    expect(r.reply).toBe('Find a cheap flight to Goa\n\n1. Search flights to Goa\n2. Compare the three cheapest\n3. Check: three flights with prices are listed\n\nShould I start?');
    expect(t.asked.some((x) => x.who === 'step')).toBe(false);
    expect((await t.j.handle('sure')).reply).toMatch(TAKEN);
    await expect.poll(() => t.j.jobs.list(t.sid)[0]!.state).toBe('done');
    expect(t.j.jobs.list(t.sid)).toHaveLength(1);
  });

  it('gives a step to the agent whose job it is', async () => {
    const t = setup((who, a, n) => (who === 'plan' ? PLAN.replace('"who":"Jini"', '"who":"Scout","why":"it finds flights"') : who === 'helper' ? 'AirX 3,100' : normal(who, a, n)));
    t.j.workforce.create({ name: 'Scout', role: 'Finds flights' });
    await t.j.handle(BIG);
    await expect.poll(() => t.j.jobs.list(t.sid)[0]!.state).toBe('done');
    const s = t.j.jobs.list(t.sid)[0]!.steps[0]!;
    expect(s).toMatchObject({ who: 'Scout', why: 'it finds flights', result: 'AirX 3,100' });
    expect(t.j.workforce.findByName('Scout')!.stats).toMatchObject({ done: 1 });
    expect(t.asked.find((x) => x.who === 'plan')!.a.user).toContain('- Scout: Finds flights');
  });

  it('a question for permission holds the job, not the chat, and the job goes on after the answer', async () => {
    const t = setup((who, a, n) => (who === 'step' && n === 1 ? { tool: 'install_capability', args: { query: 'x' } } : normal(who, a, n)));
    t.j.tools.unregisterWhere((n) => n === 'install_capability');
    t.j.tools.register({ name: 'install_capability', summary: 'Install something.', doc: 'x', args: z.object({ query: z.string() }), examples: [], risk: 'controlled', run: async () => ({ status: 'ok', say: 'Installed.' }) } as never);
    let answer!: (yes: boolean) => void;
    t.j.setApprover(() => new Promise<boolean>((r) => (answer = r)));
    await t.j.handle(BIG);
    await expect.poll(() => t.j.jobs.open()[0]).toMatchObject({ state: 'waiting', waits: 'it needs your OK, on the card' });
    expect((await t.j.handle("what's the weather?")).reply).toBe('Sunny, 31 degrees.');
    expect((await t.j.handle('yes')).reply).toContain('press the button on the card');
    answer(true);
    await expect.poll(() => t.j.jobs.list(t.sid)[0]!.state).toBe('done');
    expect(t.j.jobs.list(t.sid)[0]!.steps[0]!.tools[0]).toMatchObject({ tool: 'install_capability', status: 'ok' });
  });

  it('waits for the mouse and keyboard, until the user says go ahead, and never shares them', async () => {
    const t = setup((who, a, n) => (who === 'step' && n === 1 ? { tool: 'open_url', args: { url: 'https://goa.example' } } : normal(who, a, n)));
    await t.j.handle(BIG);
    await expect.poll(() => t.j.jobs.open()[0]?.waits).toContain('mouse and keyboard');
    expect(t.opened).toEqual([]);
    expect((await t.j.handle('go ahead')).reply).toBe('OK, I go on.');
    await expect.poll(() => t.opened, { timeout: 3000 }).toEqual(['https://goa.example/']);
    await expect.poll(() => t.j.jobs.list(t.sid)[0]!.state).toBe('done');
    const gate = new Turnstile();
    const seen: string[] = [];
    await Promise.all(['a', 'b', 'c'].map(async (x) => {
      const leave = await gate.enter();
      seen.push(`${x}+`);
      await wait(5);
      seen.push(`${x}-`);
      leave();
    }));
    expect(seen).toEqual(['a+', 'a-', 'b+', 'b-', 'c+', 'c-']);
  });
});

describe('small parts', () => {
  it('reads how a step ended', () => {
    expect(verdict('I found it: 42', [])).toEqual({ state: 'done', text: 'I found it: 42' });
    expect(verdict('**ASK:** Which city?', [])).toEqual({ state: 'ask', text: 'Which city?' });
    expect(verdict('tried twice\nFAILED: login needed', [])).toEqual({ state: 'failed', text: 'login needed' });
    expect(verdict('All good', [{ tool: 'web_search', status: 'failed', message: 'down' }]).state).toBe('failed');
  });

  it('finds the folder the user named', () => {
    const dir = mkdtempSync(join(tmpdir(), 'my shop '));
    expect(folderIn([`fix the login bug in ${dir} and run the tests`])).toBe(dir);
    expect(folderIn([`fix it in "${dir}"`])).toBe(dir);
    expect(folderIn(['fix the bug in my shop'])).toBeUndefined();
  });

  it('the free limit makes work wait, never the conversation', async () => {
    const gate = new ModelGate(5);
    const waits: (number | undefined)[] = [];
    gate.onWait = (u) => waits.push(u);
    let n = 0;
    const model = gate.wrap(new MockLanguageModelV4({ doGenerate: (async () => {
      if (n++ === 0) throw Object.assign(new Error('429 too many requests'), { statusCode: 429, responseHeaders: { 'retry-after': '0.05' } });
      return { content: [{ type: 'text', text: 'ok' }], finishReason: { unified: 'stop', raw: '' }, usage, warnings: [] };
    }) as never })) as MockLanguageModelV4;
    const r = await model.doGenerate({ prompt: [] } as never);
    expect(r.content).toEqual([{ type: 'text', text: 'ok' }]);
    expect(waits[0]).toBeGreaterThan(0);
    expect(waits.at(-1)).toBeUndefined();
    const over = gate.talk();
    let done = false;
    const p = Promise.resolve(model.doGenerate({ prompt: [] } as never)).then(() => (done = true));
    await wait(40);
    expect(done).toBe(false);
    over();
    await p;
    expect(done).toBe(true);
  });

  it('says a short version aloud', () => {
    expect(spoken('Done.')).toBe('Done.');
    expect(spoken('## Flights\n\n| a | b |\n|---|---|\n- **AirX** at 6 am\n- BlueJet at 9 am\n\nSee [the page](https://x.example/a).')).toBe('Flights. AirX at 6 am. BlueJet at 9 am. See the page.');
    const long = spoken('First sentence is here and it says something. '.repeat(20));
    expect(long.length).toBeLessThanOrEqual(240);
    expect(long.endsWith('.')).toBe(true);
    expect(newsText([])).toBe('');
  });
});

describe('several models', () => {
  const m = (f: () => Promise<string>) => new MockLanguageModelV4({ doGenerate: (async (o: { abortSignal?: AbortSignal }) => ({ content: [{ type: 'text', text: await Promise.race([f(), new Promise<never>((_, no) => o.abortSignal?.addEventListener('abort', () => no(o.abortSignal!.reason)))]) }], finishReason: { unified: 'stop', raw: '' }, usage, warnings: [] })) as never });
  it('one that hangs or fails is passed over, and the one that worked is asked first next time', async () => {
    let slow = 0;
    const c = ModelGate.chain([m(async () => (slow++, new Promise<never>(() => undefined))), m(async () => 'second')], 40) as MockLanguageModelV4;
    for (let i = 0; i < 2; i++) expect((await c.doGenerate({ prompt: [] } as never)).content).toEqual([{ type: 'text', text: 'second' }]);
    expect(slow).toBe(1);
    // Whoever can wait should hear about the limit, not about the one that broke after it.
    const full = ModelGate.chain([m(async () => Promise.reject(Object.assign(new Error('slow down'), { statusCode: 429 }))), m(async () => Promise.reject(new Error('b')))], 40) as MockLanguageModelV4;
    await expect(full.doGenerate({} as never)).rejects.toThrow('slow down');
    // One model alone gets a limit of its own too, or a silent one would hold up a job for good.
    const alone = ModelGate.chain([m(async () => new Promise<never>(() => undefined))], 10, 30) as MockLanguageModelV4;
    await expect(alone.doGenerate({} as never)).rejects.toMatchObject({ stalled: true });
    const bad = ModelGate.chain([m(async () => Promise.reject(new Error('a'))), m(async () => Promise.reject(new Error('b')))], 40) as MockLanguageModelV4;
    await expect(bad.doGenerate({ prompt: [] } as never)).rejects.toThrow('b');
  });
});

describe('a model that goes away', () => {
  it('is waited for, and what the step did already is not done twice', async () => {
    let gone = 0;
    const t = setup((who, a, n) => {
      if (who !== 'step') return normal(who, a, n);
      if (n === 1) return { tool: 'save_file', args: { name: 'Flights.md', text: 'AirX' } };
      if (gone++ < 1) throw Object.assign(new Error('the language model stopped responding'), { stalled: true });
      return 'AirX 6 am 3,100';
    });
    (t.j as unknown as { site: { waits: number[] } }).site.waits = [300, 300];
    await t.j.handle(BIG);
    await expect.poll(() => t.j.jobs.list()[0]!.waits ?? '', { timeout: 15000, interval: 20 }).toContain('does not answer');
    await expect.poll(() => t.j.jobs.list()[0]!.state, { timeout: 15000 }).toBe('done');
    const again = t.asked.filter((x) => x.who === 'step').find((x) => x.a.all.includes('was interrupted before'));
    expect(again?.a.all).toContain('Flights.md');
    expect(isAway(new Error('x', { cause: new Error('ECONNRESET') }))).toBe(true);
    expect(isAway(new Error('invalid api key'))).toBe(false);
  }, 30000);
});

describe('proof', () => {
  it('looks into saved files itself, so a claim is not enough', () => {
    const dir = mkdtempSync(join(tmpdir(), 'proof-'));
    writeFileSync(join(dir, 'My notes v1.2.md'), 'Tea is a drink');
    const step = (note: string) => ({ tools: [{ tool: 'save_file', status: 'ok', note }] });
    expect(savedFiles([step(`Saved ${join(dir, 'My notes v1.2.md')}.`)])).toContain('it is there, 14 characters. It begins:\nTea is a drink');
    expect(savedFiles([step(`Saved ${join(dir, 'Other.txt')}.`)])).toContain('it is not there');
    expect(savedFiles([{ tools: [] }])).toBe('');
  });
});
