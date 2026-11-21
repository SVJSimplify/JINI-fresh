import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { McpAuthorizationError, McpManager } from '../src/mcp.js';

describe('mcp', () => {
  const m = new McpManager();
  afterAll(() => m.disconnectAll());

  it('denies unauthorized employees before connecting', async () => {
    m.add({ id: 'nope', transport: 'stdio', command: 'definitely-not-a-real-binary' });
    await expect(m.listTools('nope', 'emp1')).rejects.toBeInstanceOf(McpAuthorizationError);
    await expect(m.callTool('nope', 't', {}, 'emp1')).rejects.toBeInstanceOf(McpAuthorizationError);
    expect(m.list()[0]!.connected).toBe(false);
  });

  it('allows granted employees and a real stdio server round-trip', async () => {
    const script = fileURLToPath(new URL('./fixtures/mcp-server.mjs', import.meta.url));
    m.add({ id: 'fx', transport: 'stdio', command: process.execPath, args: [script], authorized: ['emp1'] });
    await expect(m.listTools('fx', 'emp2')).rejects.toBeInstanceOf(McpAuthorizationError);
    const tools = await m.listTools('fx', 'emp1');
    expect(tools.map((t) => t.name)).toEqual(['add']);
    const r = (await m.callTool('fx', 'add', { a: 2, b: 3 }, 'emp1')) as { content: { text: string }[] };
    expect(r.content[0]!.text).toBe('5');
    m.revoke('fx', 'emp1');
    await expect(m.callTool('fx', 'add', { a: 1, b: 1 }, 'emp1')).rejects.toBeInstanceOf(McpAuthorizationError);
    expect((await m.health('fx')).connected).toBe(true);
  });
});
