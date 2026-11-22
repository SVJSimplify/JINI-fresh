import { describe, expect, it } from 'vitest';
import { ConfigurableProvider, RuleProvider, configFromEnv, createProvider, getKindConfig, listModels, maskConfig, parseLLMBody, saveProviderConfig, type FetchLike } from '../src/llm.js';
import { Jini } from '../src/orchestrator.js';
import { Store } from '../src/store.js';

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, any>;
}

function mock(reply: unknown, ok = true) {
  const calls: Call[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return { ok, status: ok ? 200 : 401, text: async () => JSON.stringify(reply), json: async () => reply };
  };
  return { f, calls };
}

function rawMock(raw: string) {
  const calls: Call[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body ? JSON.parse(init.body) : {} });
    return { ok: true, status: 200, text: async () => raw, json: async () => JSON.parse(raw) };
  };
  return { f, calls };
}

describe('llm providers', () => {
  it('openai-compatible request shape', async () => {
    const { f, calls } = mock({ choices: [{ message: { content: 'hi' } }] });
    const p = new ConfigurableProvider({ kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', apiKey: 'sk-test-12345', model: 'llama3' }, f);
    expect(await p.complete({ system: 'sys', messages: [{ role: 'user', content: 'yo' }], json: true })).toBe('hi');
    const c = calls[0]!;
    expect(c.url).toBe('http://localhost:11434/v1/chat/completions');
    expect(c.headers.authorization).toBe('Bearer sk-test-12345');
    expect(c.body.model).toBe('llama3');
    expect(c.body.stream).toBe(false);
    expect(c.body.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'yo' }
    ]);
    expect(c.body.response_format).toEqual({ type: 'json_object' });
  });

  it('anthropic request shape', async () => {
    const { f, calls } = mock({ content: [{ type: 'text', text: 'hello' }] });
    const p = new ConfigurableProvider({ kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'k-abc', model: 'claude-sonnet-5-5' }, f);
    expect(await p.complete({ system: 'sys', messages: [{ role: 'user', content: 'yo' }] })).toBe('hello');
    const c = calls[0]!;
    expect(c.url).toBe('https://api.anthropic.com/v1/messages');
    expect(c.headers['x-api-key']).toBe('k-abc');
    expect(c.headers['anthropic-version']).toBe('2023-06-01');
    expect(c.body.system).toBe('sys');
    expect(c.body.model).toBe('claude-sonnet-5-5');
    expect(c.body.messages).toEqual([{ role: 'user', content: 'yo' }]);
    expect(c.body.max_tokens).toBeGreaterThan(0);
  });

  it('errors without leaking the key', async () => {
    const { f } = mock({ error: 'bad key sk-leaky-999' }, false);
    const p = new ConfigurableProvider({ kind: 'openai-compatible', baseUrl: 'https://x/v1', apiKey: 'sk-leaky-999', model: 'm' }, f);
    const err = await p.complete({ system: '', messages: [{ role: 'user', content: 'a' }] }).catch((e: Error) => e);
    expect((err as Error).message).toContain('401');
    expect((err as Error).message).not.toContain('sk-leaky-999');
  });

  it('accepts a JSON body with trailing text', async () => {
    const { f } = rawMock('{"choices":[{"message":{"content":"trailing ok"}}]}\nextra junk after the json');
    const p = new ConfigurableProvider({ kind: 'openai-compatible', baseUrl: 'https://x/v1', apiKey: 'k-123456789', model: 'm' }, f);
    expect(await p.complete({ system: '', messages: [{ role: 'user', content: 'a' }] })).toBe('trailing ok');
  });

  it('joins an SSE stream body and skips [DONE]', async () => {
    const sse = [
      'data: {"choices":[{"delta":{"content":"hel"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      'data: [DONE]',
      ''
    ].join('\n');
    const { f } = rawMock(sse);
    const p = new ConfigurableProvider({ kind: 'openai-compatible', baseUrl: 'https://x/v1', apiKey: 'k-123456789', model: 'm' }, f);
    expect(await p.complete({ system: '', messages: [{ role: 'user', content: 'a' }] })).toBe('hello');
  });

  it('throws a clear error with status when no JSON is present', () => {
    expect(() => parseLLMBody('<html>gateway down</html>', 502, 'k')).toThrow(/status 502.*gateway down/);
  });

  it('lists models from the provider', async () => {
    const { f, calls } = rawMock(JSON.stringify({ data: [{ id: 'm2' }, { id: 'm1' }, { id: 'm1' }, { nope: true }] }));
    const ids = await listModels({ kind: 'openai-compatible', baseUrl: 'https://x/v1/', apiKey: 'k-123456789' }, f);
    expect(ids).toEqual(['m1', 'm2']);
    expect(calls[0]!.url).toBe('https://x/v1/models');
    expect(calls[0]!.headers.authorization).toBe('Bearer k-123456789');
  });

  it('persists config, masks key, env fallback, rule provider when unset', () => {
    const s = new Store(':memory:');
    expect(createProvider(s, {})).toBeInstanceOf(RuleProvider);
    const env = { JINI_LLM_KIND: 'anthropic', JINI_LLM_BASE_URL: 'https://api.anthropic.com/v1', JINI_LLM_API_KEY: 'envkey-123456789', JINI_LLM_MODEL: 'm' };
    expect(configFromEnv(env)!.kind).toBe('anthropic');
    expect(createProvider(s, env)).toBeInstanceOf(ConfigurableProvider);
    saveProviderConfig(s, { kind: 'openai-compatible', baseUrl: 'https://api.x.com/v1/', apiKey: 'sk-secret-123456', model: 'gpt' });
    const m = maskConfig(s.getSetting('llm.provider'));
    expect(m).toMatchObject({ configured: true, kind: 'openai-compatible', baseUrl: 'https://api.x.com/v1', model: 'gpt' });
    expect(JSON.stringify(m)).not.toContain('secret');
    expect(() => saveProviderConfig(s, { kind: 'openai-compatible', baseUrl: 'ftp://x', apiKey: 'k', model: 'm' })).toThrow();
  });

  it('keeps a separate saved key and URL per kind', () => {
    const s = new Store(':memory:');
    saveProviderConfig(s, { kind: 'openai-compatible', baseUrl: 'https://a.test/v1', apiKey: 'sk-openai-111111', model: 'gpt' });
    saveProviderConfig(s, { kind: 'anthropic', baseUrl: 'https://b.test/v1', apiKey: 'ak-anthro-222222', model: 'claude' });
    expect(getKindConfig(s, 'openai-compatible')).toMatchObject({ baseUrl: 'https://a.test/v1', apiKey: 'sk-openai-111111' });
    expect(getKindConfig(s, 'anthropic')).toMatchObject({ baseUrl: 'https://b.test/v1', apiKey: 'ak-anthro-222222' });
  });

  it('Jini provider.set requires approval and never returns the key', async () => {
    const cfg = { kind: 'openai-compatible' as const, baseUrl: 'https://x/v1', apiKey: 'sk-abcdefghij', model: 'm' };
    const denied = new Jini({ dbPath: ':memory:', env: {}, approver: async () => false });
    await expect(denied.setProviderConfig(cfg)).rejects.toThrow(/denied/);
    expect(denied.getProviderConfig().configured).toBe(false);
    const ok = new Jini({ dbPath: ':memory:', env: {}, approver: async () => true });
    const r = await ok.setProviderConfig(cfg);
    expect(r.apiKey).not.toContain('abcdefg');
    expect(ok.providerKind).toBe('llm');
    expect(JSON.stringify(ok.getProviderConfig())).not.toContain('abcdefg');
    denied.close();
    ok.close();
  });
});
