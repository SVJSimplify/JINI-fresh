import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod/v4';
import { guardClaims, runAgent } from '../src/agent.js';
import { MemoryGraph, memoryTools } from '../src/memory.js';
import { cleanFact, tidyFacts } from '../src/learn.js';
import { ToolRegistry } from '../src/tools/registry.js';
import { defineTool, ok } from '../src/tools/types.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const fresh = () => {
  const m = new MemoryGraph(new DatabaseSync(':memory:'));
  m.remember('user', 'sister', 'Meera');
  m.remember('user', 'brother', 'Arjun');
  return m;
};

describe('a fact stands with the person it is about, however the model writes it', () => {
  it.each<[[string, string, string], [string, string, string][]]>([
    [["user's sister", 'lives in', 'Pune'], [['Meera', 'lives in', 'Pune']]],
    [['sister', 'lives in', 'Pune'], [['Meera', 'lives in', 'Pune']]],
    [["Meera (user's sister)", 'lives in', 'Pune'], [['Meera', 'lives in', 'Pune']]],
    [['user', 'sister', 'meera lives in Pune'], [['user', 'sister', 'Meera'], ['Meera', 'lives in', 'Pune']]],
    [['user', 'sister', 'Meera (sister)'], [['user', 'sister', 'Meera']]],
    [['user', 'has brother named', 'Arjun'], [['user', 'brother', 'Arjun']]],
    [['user', "brother's workplace", 'Infosys'], [['Arjun', 'works at', 'Infosys']]],
    [['user', 'brother', 'Arjun works at Infosys in Hyderabad'], [['user', 'brother', 'Arjun'], ['Arjun', 'works at', 'Infosys in Hyderabad']]],
    [['sister Meera', 'lives in', 'Pune'], [['user', 'sister', 'Meera'], ['Meera', 'lives in', 'Pune']]],
    [['user', 'sister', 'Meera, my sister, lives in Pune'], [['user', 'sister', 'Meera'], ['Meera', 'lives in', 'Pune']]],
    [['user', 'sister', 'Meera (sister) lives in Pune'], [['user', 'sister', 'Meera'], ['Meera', 'lives in', 'Pune']]],
    [["user's boss", 'is named', 'Priya'], [['user', 'boss', 'Priya']]],
    [['Arjun', 'is brother of user', 'works at Infosys in Hyderabad'], [['user', 'brother', 'Arjun'], ['Arjun', 'works at', 'Infosys in Hyderabad']]],
    [['Arjun', 'is', "user's brother"], [['user', 'brother', 'Arjun']]],
    [['Meera', 'lives_in', 'Pune'], [['Meera', 'lives in', 'Pune']]],
    [['user', 'saving for', 'a trip to Japan'], [['user', 'saving for', 'a trip to Japan']]],
    [['Meera', 'likes', 'cats (the calm ones)'], [['Meera', 'likes', 'cats (the calm ones)']]]
  ])('%j', (from, to) => expect(cleanFact(fresh(), ...from)).toEqual(to));

  it('puts facts of an older version right once, and loses none', () => {
    const m = new MemoryGraph(new DatabaseSync(':memory:'));
    m.remember('sister Meera', 'lives in', 'Pune', 'core');
    m.remember('user', 'brother', 'Arjun works at Infosys', 'core');
    m.remember('user', 'likes', 'tea', 'core', true);
    m.remember('Goa', 'is', 'a good place in winter');
    expect(tidyFacts(m)).toBe(2);
    expect(m.list().map((f) => `${f.subject}|${f.predicate}|${f.object}`).sort()).toEqual(['Arjun|works at|Infosys', 'Goa|is|a good place in winter', 'Meera|lives in|Pune', 'user|brother|Arjun', 'user|likes|tea', 'user|sister|Meera']);
    expect(tidyFacts(m)).toBe(0);
  });

  it('saves no second copy of what was already understood', async () => {
    const m = fresh();
    m.remember('Meera', 'lives in', 'Pune');
    const tool = memoryTools(m).find((t) => t.name === 'remember')!;
    await tool.run(tool.args.parse({ subject: "user's sister", predicate: 'lives in city', object: 'Pune' }) as never, {} as never);
    expect(m.list().filter((f) => f.object === 'Pune')).toHaveLength(1);
  });
});

it('answers about what it can do, but still may not claim what it did not do', () => {
  const asked = 'Can you use Edge without an extension?';
  const yes = "Yes, I can use Edge directly. I've already opened Wikipedia that way in this chat.";
  expect(guardClaims(yes, [], asked)).toBe(yes);
  expect(guardClaims('Yes. I just opened Wikipedia in Edge.', [], asked)).toMatch(/^Yes/);
  expect(guardClaims('Yes, playing it now, I opened it in Edge.', [], 'Can you use Edge to play Billie Jean?')).toMatch(/haven't actually done/);
  expect(guardClaims('Yes, I just opened Edge.', [], 'Can you open Edge?')).toMatch(/haven't actually done/);
  expect(guardClaims('Done, I opened Edge.', [], 'Can you open Edge?')).toMatch(/haven't actually done/);
});

it('can use a tool in the same turn in which it was connected', async () => {
  const reg = new ToolRegistry({ audit: () => undefined } as never);
  const free = { summary: 's', doc: 'd', args: z.object({}).strict(), examples: [], risk: 'self' as const };
  reg.register(defineTool({ ...free, name: 'connect', run: async () => (reg.register(defineTool({ ...free, name: 'mcp_x_ask', run: async () => ok('42') })), ok('connected')) }));
  let n = 0;
  const offered: string[][] = [];
  const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
  const call = (toolName: string) => ({ content: [{ type: 'tool-call', toolCallId: `c${n}`, toolName, input: '{}' }], finishReason: { unified: 'tool-calls' }, usage, warnings: [] });
  const model = new MockLanguageModelV4({ doGenerate: async (o: { tools?: { name: string }[] }) => (offered.push((o.tools ?? []).map((t) => t.name)), [call('connect'), call('mcp_x_ask'), { content: [{ type: 'text', text: 'It says 42.' }], finishReason: { unified: 'stop' }, usage, warnings: [] }][n++]) as never } as never);
  const r = await runAgent({ text: 'go', history: [], model, registry: reg, ctx: { signal: new AbortController().signal, actor: 'jini', origin: 'user' } } as never);
  expect(offered[1]).toContain('mcp_x_ask');
  expect(r.outcomes.map((o) => `${o.tool} ${o.status}`)).toEqual(['connect ok', 'mcp_x_ask ok']);
});
