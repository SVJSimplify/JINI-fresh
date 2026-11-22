import { describe, expect, it } from 'vitest';
import { IntentRouter, ruleIntent } from '../src/intent.js';
import { RuleProvider, type LLMProvider } from '../src/llm.js';

describe('intent rules', () => {
  const cases: [string, string][] = [
    ['research the best electric cars of 2026', 'research'],
    ['every morning at 8 summarize my news', 'automation'],
    ['remind me daily at 9:30 to stretch', 'automation'],
    ['create an employee that triages my inbox', 'create_employee'],
    ['delete agent Researcher', 'delete_employee'],
    ['remove the research employee', 'delete_employee'],
    ['open spotify', 'open_app'],
    ['go to https://example.com', 'browse'],
    ['install the pdf skill', 'install_capability'],
    ['add a dashboard panel for my goals', 'ui_extension'],
    ['hello there', 'chat']
  ];
  for (const [t, i] of cases) it(`${t} -> ${i}`, () => expect(ruleIntent(t).intent).toBe(i));

  it('extracts entities and flags clarification', () => {
    expect(ruleIntent('open visual studio code').entities.app).toBe('visual studio code');
    const a = ruleIntent('remind me every evening at 6 to call mom');
    expect(JSON.parse(a.entities.schedule!)).toEqual({ kind: 'daily', hour: 18, minute: 0 });
    expect(ruleIntent('schedule something later').needsClarification).toBe(true);
  });

  it('routes delete requests before research and extracts the agent name', () => {
    const a = ruleIntent('delete agent Researcher');
    expect(a.intent).toBe('delete_employee');
    expect(a.entities.name).toBe('Researcher');
    const b = ruleIntent('remove the research employee');
    expect(b.intent).toBe('delete_employee');
    expect(b.intent).not.toBe('research');
    expect(b.entities.name).toBe('research');
  });

  it('uses LLM json when available and falls back on bad output', async () => {
    const good: LLMProvider = { kind: 'llm', complete: async () => '{"intent":"browse","confidence":0.95,"entities":{"url":"x.com"}}' };
    const r = new IntentRouter(good);
    expect((await r.resolve('whatever')).intent).toBe('browse');
    r.setProvider({ kind: 'llm', complete: async () => 'not json' });
    expect((await r.resolve('open spotify')).intent).toBe('open_app');
    r.setProvider(new RuleProvider());
    expect((await r.resolve('open spotify')).intent).toBe('open_app');
  });
});
