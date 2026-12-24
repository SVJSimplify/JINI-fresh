import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { Fabric } from '../src/fabric.js';
import { learn, personal } from '../src/learn.js';
import { MemoryGraph, memoryTools } from '../src/memory.js';
import { Jini } from '../src/orchestrator.js';
import { SessionStore } from '../src/sessions.js';
import { Store } from '../src/store.js';
import { groupOf, oneWord, sentence, sift, twins, worth } from '../src/worth.js';
import { FACTS, others, trivia } from './fixtures/recall.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const world = () => {
  const db = new DatabaseSync(':memory:');
  const chats = new SessionStore(db);
  const facts = new MemoryGraph(db);
  return { db, chats, facts, fabric: new Fabric(db, facts, chats) };
};
const says = (text: string) => new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: 'text', text }], finishReason: { unified: 'stop' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] }) as never });
const offline = { env: {}, launcher: async () => undefined, webFetch: async () => ({ ok: false, status: 500, text: async () => '' }) };

/** Seen on a real map, saved by a small model as facts about its user. */
const JUNK: [string, string, string][] = [
  ['user', 'wants to return to', 'previous short'], ['user', 'wants to open it in', 'their browser'], ['user', 'wants to find', 'a repo that runs their entire life'], ['user', 'wants installed', 'Claude Code Plugin into me'],
  ['user', 'wants', 'links for them'], ['user', 'wants', 'proper current deals'], ['user', 'is watching', 'a video'], ['user', 'wants to play', 'Billie Jean for me'], ['user', 'asked', 'How do I add Jini'], ['user', 'uses', 'it']
];

describe('what deserves a place in memory', () => {
  it.each(JUNK)('not a request: %s %s %s', (s, p, o) => expect(worth(s, p, o)).toBe('no'));

  it.each<[string, string, string]>([
    ['user', 'wants to', 'learn Spanish'], ['user', 'wants to', 'open a bakery'], ['user', 'wants to', 'play the guitar'], ['user', 'wants to find', 'a new job'], ['user', 'is looking for', 'a flat in Pune'], ['user', 'wants', 'a dog'],
    ['user', 'wants to', 'build an app for farmers'], ['user', 'wants', 'Jini to answer in Hindi'], ['user', 'likes', 'short videos'], ['user', 'uses', 'Spotify'], ['Priya', 'wants to', 'see the northern lights'], ['user', 'entering', 'a hackathon']
  ])('a goal or a habit stays: %s %s %s', (s, p, o) => expect(worth(s, p, o)).toBe('keep'));

  it('a limit for one purchase is for today', () => expect(worth('user', 'budget', 'under 3 lakhs')).toBe('today'));

  it('loses none of the real facts', () => {
    for (const f of [...FACTS, ...others(300), ...trivia(300)]) expect(worth(...f), f.join(' ')).toBe('keep');
  });

  it('is the rule for what is picked up from a chat, whatever the model says', async () => {
    const { facts } = world();
    const said = ['I want to find a repo that runs their entire life, open it in their browser', 'my sister is Asha and I moved to Pune, my budget is under 3 lakhs'];
    await learn(facts, said, says('{"s":"user","p":"wants to find","o":"a repo that runs their entire life"}\n{"s":"user","p":"wants to open it in","o":"their browser"}\n{"s":"user","p":"sister","o":"Asha"}\n{"s":"user","p":"moved to","o":"Pune"}\n{"s":"user","p":"budget","o":"under 3 lakhs"}'));
    expect(facts.list().map((f) => `${f.predicate} ${f.object} ${f.layer}`).sort()).toEqual(['budget under 3 lakhs working', 'lives in Pune episodic', 'sister Asha episodic']);
    expect(facts.page().text).not.toContain('lakhs');
  });

  it('is the rule for the remember tool too, unless the user said to remember it', async () => {
    const { facts } = world();
    let said = 'open it in my browser';
    const tool = memoryTools(facts, () => said).find((t) => t.name === 'remember')!;
    const run = (a: object) => tool.run(tool.args.parse(a) as never, { sessionId: 'x' } as never);
    const wish = { subject: 'user', predicate: 'wants to find', object: 'a repo for the hackathon', layer: 'core' };
    expect((await run(wish)).status).toBe('not_possible');
    expect(facts.list()).toEqual([]);
    said = 'remember that I want to find a repo for the hackathon';
    expect((await run(wish)).status).toBe('ok');
    expect(facts.list()).toHaveLength(1);
  });

  it('does not ask the model about plain orders', () => {
    expect(personal(['find me a car under 3 lakhs', 'can you open YouTube for me', 'please show me the news'])).toEqual([]);
    expect(personal(['book a table, my wife is allergic to nuts', 'Asha told me she is moving', 'I play badminton'])).toHaveLength(3);
  });
});

describe('one fact, one place', () => {
  it('a new home replaces the old one, whichever word the model picks', async () => {
    const { facts } = world();
    facts.remember('user', 'lives in', 'Hyderabad');
    await learn(facts, ['I moved to Pune last week'], says('{"s":"user","p":"moved to","o":"Pune"}'));
    expect(facts.list().map((f) => f.object)).toEqual(['Pune']);
    expect(oneWord('works for')).toBe('works at');
  });

  it('knows two ways of writing one thing', () => {
    const f = (subject: string, predicate: string, object: string) => ({ subject, predicate, object });
    expect(twins(f('user', 'loves', 'the Beatles'), f('me', 'likes', 'Beatles'))).toBe(true);
    expect(twins(f('user', 'likes', 'tea'), f('user', 'dislikes', 'tea'))).toBe(false);
    expect(twins(f('Asha', 'likes', 'tea'), f('user', 'likes', 'tea'))).toBe(false);
  });

  it('clears out what was saved before, once, and it can be put back', async () => {
    const store = new Store(':memory:');
    const old = new MemoryGraph(store.db);
    for (const [s, p, o] of JUNK) old.remember(s, p, o, 'core', true);
    old.remember('user', 'sister', 'Asha', 'core');
    old.remember('user', 'loves', 'Beatles', 'episodic', true);
    old.remember('user', 'likes', 'the Beatles', 'core', true);
    const j = new Jini({ store, model: says('ok'), ...offline });
    expect(j.memory.list().map((f) => f.object).sort()).toEqual(['Asha', 'the Beatles']);
    await new Promise((r) => setTimeout(r, 5));
    const entry = j.undo.list().find((u) => /^Forgot/.test(JSON.stringify(Object.values(u))) || u.kind === 'memory')!;
    expect(entry).toBeTruthy();
    j.putBack(entry.id);
    expect(j.memory.list()).toHaveLength(JUNK.length + 3);
    j.close();
  });

  it('sifting twice changes nothing', () => {
    const { facts } = world();
    for (const [s, p, o] of [...FACTS, ...JUNK]) facts.remember(s, p, o, 'episodic', true);
    expect(sift(facts)).toBe(JUNK.length);
    expect(sift(facts)).toBe(0);
    expect(facts.list()).toHaveLength(FACTS.length);
  });

  it('a topic goes with its last fact, also when a chat said the word', async () => {
    const { chats, facts, fabric } = world();
    const c = chats.create('Cars');
    fabric.put('chat', `chat:${c.id}`, c.title);
    const f = facts.remember('user', 'budget', 'under 3 lakhs');
    facts.remember('user', 'likes', 'hatchbacks');
    fabric.mention(`chat:${c.id}`, 'cars under 3 lakhs, hatchbacks');
    facts.forgetOne(f.id);
    await Promise.resolve();
    expect(fabric.named('under 3 lakhs')).toBeUndefined();
    expect(fabric.named('hatchbacks')).toBeTruthy();
  });

  it('left-over topics from before go when Jini starts', () => {
    const { db, chats, facts, fabric } = world();
    fabric.put('topic', 'topic:links-for-them', 'links for them');
    fabric.tie('chat:1', 'about', 'topic:links-for-them');
    expect(new Fabric(db, facts, chats).named('links for them')).toBeUndefined();
  });
});

describe('for the person', () => {
  it.each<[[string, string, string], string, string]>([
    [['user', 'lives in', 'Pune'], 'You live in Pune', 'you'],
    [['user', 'is allergic to', 'peanuts'], 'You are allergic to peanuts', 'you'],
    [['user', 'sister', 'Meera'], 'Your sister is Meera', 'people'],
    [['Meera', 'lives in', 'Pune'], 'Meera lives in Pune', 'people'],
    [['user', 'likes', 'old Hindi songs'], 'You like old Hindi songs', 'likes'],
    [['user', 'favourite food', 'biryani'], 'Your favourite food is biryani', 'likes'],
    [['user', 'studies', 'pharmacology'], 'You study pharmacology', 'work'],
    [['user', 'works at', 'Solario'], 'You work at Solario', 'work'],
    [['user', 'wants to', 'open a bakery'], 'You want to open a bakery', 'plans'],
    [['user', 'teaches', 'maths'], 'You teach maths', 'you'],
    [['user', 'landlord is', 'Mr Rao'], 'Your landlord is Mr Rao', 'people'],
    [['user', 'building', 'an app for farmers'], 'You are building an app for farmers', 'work'],
    [['user', 'sibling', 'Ravi'], 'Your sibling is Ravi', 'people'],
    [['Goa', 'is', 'warm in winter'], 'Goa is warm in winter', 'more']
  ])('%j', ([subject, predicate, object], text, group) => {
    const s = sentence({ subject, predicate, object });
    expect(`${s.lead} ${s.value}`).toBe(text);
    expect(groupOf({ subject, predicate, object }, new Set(['meera']))).toBe(group);
  });

  it('a fact can be put right, and a secret still cannot be saved', () => {
    const j = new Jini({ dbPath: ':memory:', model: says('ok'), ...offline });
    const f = j.memory.remember('user', 'sister', 'Mera');
    expect(j.changeFact(f.id, 'Meera')).toBe(true);
    expect(j.known()).toMatchObject([{ lead: 'Your sister is', value: 'Meera', group: 'people', layer: 'core', via: 'told' }]);
    expect(() => j.changeFact(j.known()[0]!.id, 'password is Hunter22')).toThrow(/never saved/);
    j.close();
  });
});
