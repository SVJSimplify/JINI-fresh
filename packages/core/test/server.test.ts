import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Jini } from '../src/orchestrator.js';
import { startServer } from '../src/server.js';

function rpc(ws: WebSocket, method: string, params: object = {}): Promise<any> {
  const id = Math.random();
  return new Promise((res) => {
    const on = (d: Buffer) => {
      const m = JSON.parse(d.toString());
      if (m.id === id) {
        ws.off('message', on);
        res(m);
      }
    };
    ws.on('message', on);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

const opened = (ws: WebSocket) =>
  new Promise<void>((r) => {
    ws.once('open', () => r());
    ws.once('error', () => r());
    ws.once('close', () => r());
  });

describe('server', () => {
  it('requires token, serves provider.get masked and provider.set via approval', async () => {
    const j = new Jini({ dbPath: ':memory:', env: {} });
    const srv = await startServer(j, { port: 0 });
    const bad = new WebSocket(`ws://127.0.0.1:${srv.port}/`);
    await opened(bad);
    const denied = await rpc(bad, 'goals.list');
    expect(denied.error.code).toBe(401);

    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/?token=${srv.token}`);
    await opened(ws);
    expect((await rpc(ws, 'goals.list')).result).toEqual([]);
    expect((await rpc(ws, 'provider.get')).result).toEqual({ configured: false });

    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.event?.type === 'permission.requested') ws.send(JSON.stringify({ method: 'permission.respond', params: { requestId: m.event.request.id, approved: true } }));
    });
    const set = await rpc(ws, 'provider.set', { kind: 'openai-compatible', baseUrl: 'https://x/v1', apiKey: 'sk-supersecret-key', model: 'm' });
    expect(set.result.configured).toBe(true);
    expect(JSON.stringify(set)).not.toContain('supersecret');
    expect(JSON.stringify((await rpc(ws, 'provider.get')).result)).not.toContain('supersecret');
    ws.close();
    await srv.close();
    j.close();
  });
});
