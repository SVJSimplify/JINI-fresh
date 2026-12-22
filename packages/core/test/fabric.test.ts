import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { MockLanguageModelV4 } from 'ai/test';
import { Fabric } from '../src/fabric.js';
import { learn, personal } from '../src/learn.js';
import { isSecret, MemoryGraph } from '../src/memory.js';
import { Jini } from '../src/orchestrator.js';
import { SessionStore } from '../src/sessions.js';
import { Store } from '../src/store.js';
import { cached } from '../src/agent.js';
import { FACTS, others, QUESTIONS, trivia } from './fixtures/recall.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };

function talker(answer: (prompt: string) => string) {
  const prompts: string[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (o) => {
      const p = JSON.stringify(o.prompt);
      prompts.push(p);
      return { content: [{ type: 'text', text: answer(p) }], finishReason: { unified: 'stop', raw: undefined }, usage, warnings: [] };
    }
  });
  return { model, prompts };
}

function world() {
  const db = new DatabaseSync(':memory:');
  let t = 1_700_000_000_000;
  const chats = new SessionStore(db);
  const facts = new MemoryGraph(db, () => t++);
  return { db, chats, facts, fabric: new Fabric(db, facts, chats, () => t) };
}

describe('one memory', () => {
  it('ties facts, people and chats together', () => {
    const { chats, facts, fabric } = world();
    facts.remember('user', 'sister', 'Priya', 'core', true, 'sibling, family');
    facts.remember('Priya', 'lives in', 'Pune');
    const c = chats.create('Trip ideas');
    chats.append(c.id, 'user', [{ type: 'text', text: 'Priya wants to see the old fort at Sinhagad' }]);
    fabric.put('chat', `chat:${c.id}`, c.title);
    fabric.mention(`chat:${c.id}`, 'Priya wants to see the old fort');
    expect(fabric.named('priya')).toMatchObject({ kind: 'person', name: 'Priya' });
    const about = fabric.about(fabric.named('Priya')!.id)!;
    expect(about.facts.map((f) => f.object)).toEqual(['Priya', 'Pune']);
    expect(about.ties).toEqual([expect.objectContaining({ rel: 'about', name: 'Trip ideas', kind: 'chat' })]);
    expect(fabric.recall('sibling').join('\n')).toContain('Priya lives in Pune');
    expect(fabric.recall('Sinhagad fort').join('\n')).toMatch(/Earlier chat "Trip ideas" \(.*the user said: .*Sinhagad/);
  });

  it('forgets a person with everything about them, and only that', () => {
    const { facts, fabric } = world();
    facts.remember('user', 'friend', 'Ravi', 'episodic', true);
    facts.remember('Ravi', 'works at', 'a bakery');
    facts.remember('user', 'friend', 'Sara', 'episodic', true);
    expect(fabric.forget(fabric.named('Ravi')!.id)).toBe(2);
    expect(fabric.named('Ravi')).toBeUndefined();
    expect(facts.list().map((f) => f.object)).toEqual(['Sara']);
    expect(fabric.map().things.map((t) => t.name).sort()).toEqual(['Sara', 'You']);
  });

  it('leaves no island on the map', () => {
    const { fabric } = world();
    fabric.put('app', 'app:n', 'Notepad');
    fabric.put('chat', 'chat:1', 'A chat');
    fabric.tie('chat:1', 'used', 'app:n');
    fabric.put('person', 'topic:x', 'Ravi');
    const { things, ties } = fabric.map();
    const seen = new Set(['you']);
    for (let i = 0; i < things.length; i++) for (const t of ties) if (seen.has(t.a) || seen.has(t.b)) (seen.add(t.a), seen.add(t.b));
    expect([...seen].sort()).toEqual(things.map((t) => t.id).sort());
    expect(ties.filter((t) => t.a === 'you')).toHaveLength(2);
  });

  it('does not delete by a related word', () => {
    const { facts } = world();
    facts.remember('user', 'sister', 'Priya', 'core', true, 'family, sibling');
    expect(facts.forget('family')).toBe(0);
    expect(facts.forget('my sister')).toBe(1);
  });

  it('follows what exists: a removed agent or reminder leaves memory, notes on the rest stay', () => {
    const { fabric } = world();
    fabric.sync('app', [{ id: 'spotify', name: 'Spotify' }, { id: 'paint', name: 'Paint' }]);
    fabric.note('app:spotify', 'Search opens with ctrl+k');
    expect(fabric.sync('app', [{ id: 'spotify', name: 'Spotify' }])).toEqual({ added: [], removed: ['app:paint'] });
    expect(fabric.get('app:spotify')!.note).toContain('ctrl+k');
    expect(fabric.recall('spotify').join()).toContain('Tips: Search opens with ctrl+k');
  });

  it('keeps the page the same whatever is asked, and leaves out what is on it from the note', () => {
    const { facts, fabric } = world();
    facts.remember('user', 'sister', 'Priya');
    const a = fabric.page();
    const note = fabric.forMessage('what about my sister', a.ids);
    expect(note).toBe('');
    expect(fabric.page().text).toBe(a.text);
    expect(fabric.forMessage('what about my sister', new Set())).toContain('Not from the user');
  });

  it('fills chat search once for a database from before, and cleans it with the chat', () => {
    const { db, chats } = world();
    const c = chats.create('Old');
    chats.append(c.id, 'user', [{ type: 'text', text: 'the wifi router is behind the fridge' }]);
    db.exec('DELETE FROM messages_find');
    const again = new SessionStore(db);
    expect(again.search('router')).toHaveLength(1);
    expect(again.search('router', 5, c.id)).toHaveLength(0);
    again.delete(c.id);
    expect(db.prepare('SELECT count(*) AS n FROM messages_find').get()).toEqual({ n: 0 });
  });

  it('one shared common word does not bring up an unrelated chat', () => {
    const { chats } = world();
    const c = chats.create('Groceries');
    chats.append(c.id, 'user', [{ type: 'text', text: 'open the list and add milk' }]);
    expect(chats.search('open Edge and play Billie Jean')).toEqual([]);
  });

  it('upgrades a database from before related words', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`CREATE TABLE facts (id TEXT PRIMARY KEY, subject TEXT NOT NULL, predicate TEXT NOT NULL, object TEXT NOT NULL, layer TEXT NOT NULL, strength REAL NOT NULL, hits INTEGER NOT NULL, created INTEGER NOT NULL, last_used INTEGER NOT NULL, invalid_at INTEGER);
      INSERT INTO facts VALUES ('1','user','sister','Priya','core',5,0,1,1,NULL),('2','user','old','gone','core',5,0,1,1,2);`);
    const m = new MemoryGraph(db);
    expect(m.recall('sister').map((f) => f.object)).toEqual(['Priya']);
    expect(new Fabric(db, m, new SessionStore(db)).named('Priya')).toMatchObject({ kind: 'person' });
  });
});

describe('recall', () => {
  const score = (more: [string, string, string][], first: boolean) => {
    const { facts, fabric } = world();
    for (const [s, p, o] of first ? [...FACTS, ...more] : [...more, ...FACTS]) facts.remember(s, p, o, 'episodic', true);
    const page = fabric.page();
    expect(page.text.length).toBeLessThan(6400);
    return QUESTIONS.filter(([q, a]) => page.text.includes(a) || fabric.forMessage(q, page.ids).includes(a)).length;
  };

  it('answers indirect questions, also when not everything fits', () => {
    expect(score([], true)).toBe(20);
    expect(score(others(400), true)).toBe(20);
    // The hard case: 400 newer small facts about the user push the older ones off the page.
    expect(score(trivia(400), true)).toBeGreaterThanOrEqual(13);
    expect(score(trivia(400), false)).toBeGreaterThanOrEqual(18);
  });
});

describe('learning from a quiet chat', () => {
  it('keeps what the user said, drops what the model made up, and never keeps a secret', async () => {
    const { facts } = world();
    const old = facts.remember('user', 'dog is called', 'Biscuit');
    const { model } = talker(() => '```json\n{"s":"user","p":"sister","o":"Asha","words":"sibling, family"}\n{"s":"Asha","p":"lives in","o":"Pune"}\n{"s":"user","p":"works at","o":"Google"}\n{"s":"user","p":"wifi password","o":"tiger42"}\n{"n":1,"words":"puppy, pet, vet"}\n```');
    const r = await learn(facts, ['my sister Asha just moved to Pune', 'my wifi password is tiger42'], model);
    expect(r.facts.map((f) => `${f.subject} ${f.predicate} ${f.object}`)).toEqual(['user sister Asha', 'Asha lives in Pune']);
    expect(facts.recall('puppy').map((f) => f.id)).toContain(old.id);
    expect(facts.list().some((f) => /tiger|Google/.test(f.object))).toBe(false);
  });

  it('does not call the model for a chat that says nothing about anyone, or for pasted text', async () => {
    const { facts } = world();
    const { model, prompts } = talker(() => '');
    await learn(facts, ['open spotify', 'play some jazz', `my ${'pasted '.repeat(300)}`], model);
    expect(prompts).toHaveLength(0);
    expect(personal(['मेरा नाम रवि है'])).toHaveLength(1);
  });

  it('happens once per message after the chat goes quiet, and can be switched off', async () => {
    const { model, prompts } = talker((p) => (p.includes('You keep the long-term memory') ? '{"s":"user","p":"plays","o":"badminton","words":"sport"}' : 'Nice.'));
    const j = new Jini({ dbPath: ':memory:', env: {}, model, launcher: async () => undefined, webFetch: async () => ({ ok: false, status: 500, text: async () => '' }), learnAfterMs: 30 });
    const s = j.newSession();
    await j.handle('I play badminton on Fridays', { sessionId: s.id });
    await expect.poll(() => j.memory.list().map((f) => f.object)).toEqual(['badminton']);
    const asked = prompts.filter((p) => p.includes('You keep the long-term memory'));
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toContain('Nice.');
    expect(await j.learnFrom(s.id, model)).toBe(0);
    j.setLearning(false);
    await j.handle('I also play the drums', { sessionId: s.id });
    await new Promise((r) => setTimeout(r, 80));
    expect(prompts.filter((p) => p.includes('You keep the long-term memory'))).toHaveLength(1);
    j.close();
  });

  it('knows a secret when it sees one', () => {
    for (const s of ['my password is x', 'card 4111 1111 1111 1111', 'ATM PIN 4821', 'api key sk-abcdefghijklmnop']) expect(isSecret(s), s).toBe(true);
    for (const s of ['phone 98765 43210', 'PIN code 500081', 'order 1234 5678 9012 3456', 'likes pinning photos']) expect(isSecret(s), s).toBe(false);
  });
});

describe('memory in a conversation', () => {
  it('sends the page and the note to the model, and saves neither as the user\'s words', async () => {
    const { model, prompts } = talker(() => 'Priya lives in Pune.');
    const store = new Store(':memory:');
    const j = new Jini({ store, env: {}, model, launcher: async () => undefined, webFetch: async () => ({ ok: false, status: 500, text: async () => '' }) });
    j.memory.remember('user', 'sister', 'Priya');
    const old = j.newSession();
    j.sessions.append(old.id, 'user', [{ type: 'text', text: 'the caterer for the wedding is Bluebell Foods' }]);
    const s = j.newSession();
    await j.handle('who was the wedding caterer?', { sessionId: s.id });
    expect(prompts[0]).toContain('user sister Priya');
    expect(prompts[0]).toContain('Bluebell Foods');
    expect(prompts[0]).toContain('Not from the user');
    expect(JSON.stringify(j.sessions.messages(s.id))).not.toContain('Bluebell');
    expect(j.fabric.about(`chat:${old.id}`)).not.toBeNull();
    j.deleteSession(old.id);
    expect(j.fabric.about(`chat:${old.id}`)).toBeNull();
    expect(j.fabric.recall('wedding caterer').join()).not.toContain('Bluebell');
    j.close();
  });

  it('asks Anthropic to keep the instructions, and nobody else', () => {
    const m = (provider: string) => new MockLanguageModelV4({ provider });
    expect(cached('x', m('anthropic.messages'))).toMatchObject({ role: 'system', providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } });
    expect(cached('x', m('jini.chat'))).toBe('x');
  });
});
