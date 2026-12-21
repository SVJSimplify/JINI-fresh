import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { FreefallBridge, freefallEnv } from '../src/freefall.js';
import { McpManager } from '../src/mcp.js';
import { mcpToolDefs } from '../src/tools/mcp-tools.js';

const fake = fileURLToPath(new URL('./fixtures/freefall-fake.mjs', import.meta.url));
const provider = { kind: 'openai-compatible' as const, baseUrl: 'https://api.example.com/v1', apiKey: 'sk-test', model: 'gpt-x' };

describe('freefall bridge', () => {
  it('maps the Jini provider to Freefall settings without leaking other keys', () => {
    const env = freefallEnv(provider, 't'.repeat(64), { PATH: '/bin', OPENAI_API_KEY: 'other', FREEFALL_MODE: 'drive' });
    expect(env).toMatchObject({ FREEFALL_PROVIDER: 'openai-compatible:gpt-x', OPENAI_COMPATIBLE_API_KEY: 'sk-test', FREEFALL_OPENAI_COMPATIBLE_BASE_URL: 'https://api.example.com/v1', PATH: '/bin' });
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.FREEFALL_MODE).toBeUndefined();
  });

  it('is unavailable off Windows or without the component', async () => {
    const b = new FreefallBridge(new McpManager(), { platform: 'linux' });
    expect((await b.start(provider)).state).toBe('unavailable');
    const c = new FreefallBridge(new McpManager(), { platform: 'win32', exe: '/nope/Freefall.exe' });
    expect((await c.start(provider)).state).toBe('unavailable');
  });

  it('starts the server, connects with the token and exposes its tools', async () => {
    const mcp = new McpManager();
    const b = new FreefallBridge(mcp, { platform: 'win32', exe: fake, startTimeoutMs: 15000 });
    const s = await b.start(provider);
    expect(s.state).toBe('ready');
    const defs = await mcpToolDefs(mcp);
    expect(defs.map((d) => d.name).sort()).toEqual(['mcp_freefall_act', 'mcp_freefall_observe']);
    expect(defs.find((d) => d.name === 'mcp_freefall_observe')!.risk).toBe('automatic');
    expect(defs.find((d) => d.name === 'mcp_freefall_act')!.risk).toBe('controlled');
    const r = await defs.find((d) => d.name === 'mcp_freefall_observe')!.run({}, { signal: new AbortController().signal, actor: 'jini', origin: 'user' });
    expect(JSON.stringify(r)).toContain('screen ok via openai-compatible:gpt-x');
    b.stop();
    expect(b.getStatus().state).toBe('stopped');
  }, 30000);
});
