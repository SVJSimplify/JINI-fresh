import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Jini } from '../src/orchestrator.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } as never;
const open: Jini[] = [];
afterEach(() => (vi.useRealTimers(), open.splice(0).forEach((j) => j.close())));

/** A model that answers by what it is asked. */
function make(answer: (last: string, system: string) => string | { tool: string; args: unknown } | Promise<string>) {
  const asked: { system: string; last: string }[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (o) => {
      const p = o.prompt as { role: string; content: unknown }[];
      const system = String(p.find((m) => m.role === 'system')?.content ?? '');
      const last = JSON.stringify(p.at(-1)!.content);
      asked.push({ system, last });
      const a = await answer(last, system);
      return typeof a === 'string'
        ? { content: [{ type: 'text', text: a }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] }
        : { content: [{ type: 'tool-call', toolCallId: `c${asked.length}`, toolName: a.tool, input: JSON.stringify(a.args) }], finishReason: { unified: 'tool-calls', raw: undefined }, usage, warnings: [] };
    }
  });
  const j = new Jini({ dbPath: ':memory:', env: {}, model, approver: async () => true, launcher: async () => undefined, learnAfterMs: 1e9 });
  j.windowsOpen = () => 1;
  open.push(j);
  const events: { type: string; [k: string]: unknown }[] = [];
  j.onEvent((e) => events.push(e as never));
  return { j, asked, events };
}
const texts = (j: Jini, id: string) => j.sessions.messages(id).map((m) => `${m.role[0]}: ${m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')}`);

describe('channels', () => {
  it('there is one main chat from the start, and older chats stay as they were', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'ch-')), 'jini.db');
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, created INTEGER NOT NULL, data TEXT NOT NULL);
      INSERT INTO sessions VALUES ('old1', 'Trip to Goa', 1, 5), ('old2', 'Taxes', 2, 4);
      INSERT INTO messages VALUES ('m1', 'old1', 'user', 3, '{"parts":[{"type":"text","text":"book a train"}]}'), ('m2', 'old1', 'assistant', 4, '{"parts":[{"type":"text","text":"Done."}]}');`);
    db.close();
    const a = new Jini({ dbPath: path, env: {} });
    expect(a.currentSession()).toMatchObject({ kind: 'main', title: 'Main chat' });
    expect(a.sessions.list().map((s) => [s.kind, s.title, s.messageCount])).toEqual([['main', 'Main chat', 0], ['chat', 'Trip to Goa', 2], ['chat', 'Taxes', 0]]);
    a.openSession('old1');
    a.close();
    const b = new Jini({ dbPath: path, env: {} });
    open.push(b);
    expect(b.sessions.list().filter((s) => s.kind === 'main')).toHaveLength(1);
    expect(b.currentSession().id).toBe('old1');
    expect(() => b.deleteSession(b.mainChat().id)).toThrow('The main chat stays');
    // An older chat can become a channel, and go back.
    b.channels.move('old1', 'channel');
    expect(b.channels.find('#trip to goa')?.id).toBe('old1');
    b.channels.move('old1', 'chat');
    expect(b.channels.all()).toEqual([]);
    expect(texts(b, 'old1')).toEqual(['u: book a train', 'a: Done.']);
  });

  it('is made and opened by saying so, and keeps its name', async () => {
    const { j, events } = make(() => 'Sure.');
    expect((await j.handle('make a channel for the website')).reply).toContain('#the website is open');
    const c = j.channels.find('website')!;
    expect(j.currentSession().id).toBe(c.id);
    expect(events.find((e) => e.type === 'chat.go')).toMatchObject({ sessionId: c.id });
    await j.handle('hello there');
    expect(j.sessions.get(c.id)!.title).toBe('the website');
    expect((await j.handle('create a new channel called "TOKI" for the language learning app')).reply).toBe('#TOKI is open.');
    expect(j.channels.find('#toki')!.purpose).toBe('the language learning app');
    expect((await j.handle('go to the main chat')).reply).toBe('The main chat.');
    expect(j.currentSession().kind).toBe('main');
    expect((await j.handle('open #toki')).reply).toBe('#TOKI.');
    expect(() => j.channels.create({ name: 'toki' })).toThrow('already');
  });

  it.each(['open the terminal', 'tell me a joke', 'tell Priya to call me', 'make a table', 'in Berlin, what is the weather', 'ask Claude Code to fix it', 'open the TV channel guide on the web'])('%s is not about channels', async (s) => {
    const { j } = make(() => 'Sure.');
    j.channels.create({ name: 'toki' });
    expect(await j.channels.quick(s, j.mainChat())).toBeUndefined();
  });

  it('passes work across: it is done there, with what that channel is for, and the answer comes back', async () => {
    const { j, asked, events } = make((last, system) => (/new logo/.test(last) ? (system.includes('This chat is the channel #toki') ? 'The logo is in place on all three pages.' : 'wrong chat') : 'OK.'));
    const c = j.channels.create({ name: 'toki', purpose: 'The language app', folder: 'D:\\apps\\toki', helpers: ['Scout'] });
    const main = j.mainChat();
    j.openSession(main.id);
    expect((await j.handle('tell #toki to use the new logo')).reply).toBe('Passed on to #toki. I tell you here what comes of it.');
    await vi.waitFor(() => expect(texts(j, main.id).at(-1)).toBe('a: #toki: The logo is in place on all three pages.'));
    expect(texts(j, c.id)[0]).toMatch(/^u: Use the new logo\n\n\(Passed on from the main chat/);
    expect(asked[0]!.system).toContain('It is for: The language app.');
    expect(asked[0]!.system).toContain('D:\\apps\\toki');
    expect(asked[0]!.system).toContain('Scout');
    expect(asked[0]!.system).toContain('was passed on from another chat');
    // The window hears of it, also when it is somewhere else.
    expect(events.filter((e) => e.type === 'message' && e.sessionId === main.id && e.news)).toHaveLength(1);
    expect(j.currentSession().id).toBe(main.id);
    expect((await j.handle('tell #nope to stop')).reply).toBe('There is no channel called nope. There is #toki.');
  });

  it('shows who works, who needs the user and what is new, and every chat knows of the others', async () => {
    let go: () => void = () => undefined;
    const { j, asked } = make((last) => (/slow/.test(last) ? new Promise<string>((r) => (go = () => r('Finished.'))) : 'OK.'));
    const c = j.channels.create({ name: 'site' });
    j.channels.create({ name: 'quiet one' });
    j.openSession(j.mainChat().id);
    const run = j.handle('something slow', { sessionId: c.id });
    await vi.waitFor(() => expect(j.channels.view(c)).toMatchObject({ state: 'working', line: 'something slow' }));
    await j.handle('hello');
    expect(asked.at(-1)!.system).toMatch(/This is the main chat[^]*#site: working on: something slow[^]*|This is the main chat/);
    expect(asked.at(-1)!.system).toContain('- #site: working on: something slow');
    expect(asked.at(-1)!.system).toContain('- #quiet one: nothing yet');
    expect((await j.handle("what's going on in my channels?")).reply).toBe('#site: working, something slow. #quiet one: nothing yet.');
    go();
    await run;
    expect(j.channels.view(j.sessions.get(c.id)!)).toMatchObject({ state: 'new', line: 'Finished.' });
    j.openSession(c.id);
    expect(j.channels.view(j.sessions.get(c.id)!).state).toBe('');
  });

  it('the model can read and pass, but not send what was passed on around in circles', async () => {
    const { j } = make((last) => (/ping/.test(last) && !/result/.test(last) ? { tool: 'channel', args: { do: 'pass', name: 'main', text: 'pong' } } : /tool-result/.test(last) ? (/goes back by itself/.test(last) ? 'Refused.' : 'Went through.') : 'OK.'));
    const c = j.channels.create({ name: 'loop' });
    j.channels.pass(j.mainChat(), c, 'ping');
    await vi.waitFor(() => expect(texts(j, j.mainChat().id).at(-1)).toBe('a: #loop: Refused.'));
    const r = await j.tools.call('channel', { do: 'read', name: 'loop' }, { signal: AbortSignal.timeout(5000), actor: 'jini', origin: 'user', sessionId: j.mainChat().id });
    expect(r).toMatchObject({ status: 'ok' });
    expect(r.message).toContain('User, just now: ping');
  });
});

describe('scheduled work', () => {
  const at = (j: Jini, text: string, x = {}) => j.scheduler.create({ name: text, schedule: { kind: 'interval', ms: 3600_000 }, action: { type: 'handle', text }, ...x });
  it('tells what came out in the chat it was asked for in', async () => {
    const { j } = make((last) => (/runs by itself, every hour/.test(last) ? 'The site is up.' : 'no'));
    const c = j.channels.create({ name: 'site' });
    await j.scheduler.runNow(at(j, 'Check the site', { sessionId: c.id }).id);
    expect(texts(j, c.id)).toEqual(['a: The site is up.']);
    j.deleteSession(c.id);
    await j.scheduler.runNow(at(j, 'Check the site again', { sessionId: c.id }).id);
    expect(texts(j, j.mainChat().id)).toEqual(['a: The site is up.']);
  });
  it('keeps quiet when nothing is new, and remembers what the user heard last', async () => {
    const say = ['On time, gate 4.', 'Nothing new.', 'Delayed by two hours.'];
    const { j, asked } = make(() => say.shift() ?? 'Nothing new');
    const a = at(j, 'Check flight AI 302', { onlyNews: true });
    for (let i = 0; i < 4; i++) await j.scheduler.runNow(a.id);
    expect(texts(j, j.mainChat().id)).toEqual(['a: On time, gate 4.', 'a: Delayed by two hours.']);
    expect(j.scheduler.history(a.id).map((h) => h.result)).toEqual(['On time, gate 4.', 'Nothing new', 'Delayed by two hours.', 'Nothing new']);
    expect(asked[2]!.last).toContain('The last thing they heard: \\"On time, gate 4.');
    expect(asked[3]!.last).toContain('Delayed by two hours.');
  });
  it('brings the briefing even when the language model does not answer', async () => {
    const { j } = make(() => Promise.reject(new Error('no money left')));
    const a = at(j, 'Give me my briefing');
    const r = await j.scheduler.runNow(a.id);
    expect(r.ok).toBe(true);
    expect(texts(j, j.mainChat().id)[0]).toContain('Reminders:');
    const b = await j.scheduler.runNow(at(j, 'Check the site').id);
    expect(b.ok).toBe(false);
  }, 30_000);
});
