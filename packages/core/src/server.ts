import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type { PermissionRequest } from './contracts.js';
import type { Jini } from './orchestrator.js';
import { toMindMap } from './visual.js';

export interface ServerOptions {
  port?: number;
  host?: string;
  token?: string;
}

export interface RunningServer {
  port: number;
  host: string;
  token: string;
  close(): Promise<void>;
}

function tokenOk(given: string | null | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface Rpc {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

export async function startServer(jini: Jini, opts: ServerOptions = {}): Promise<RunningServer> {
  // SECURITY: loopback-only bind; every connection must present the random pairing token before any method runs.
  const host = opts.host ?? '127.0.0.1';
  const token = opts.token ?? randomBytes(24).toString('hex');
  const wss = new WebSocketServer({ host, port: opts.port ?? 7777 });
  await new Promise<void>((res, rej) => {
    wss.once('listening', res);
    wss.once('error', rej);
  });
  const clients = new Set<WebSocket>();
  const pending = new Map<string, (approved: boolean) => void>();
  const send = (ws: WebSocket, m: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  };
  const broadcast = (m: unknown) => clients.forEach((c) => send(c, m));

  jini.setApprover((req: PermissionRequest) => {
    if (!clients.size) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      pending.set(req.id, resolve);
      broadcast({ event: { type: 'permission.request', request: req } });
    });
  });
  const off = jini.onEvent((e) => broadcast({ event: e }));

  const methods: Record<string, (p: Record<string, unknown>) => Promise<unknown> | unknown> = {
    handle: (p) => jini.handle(String(p.text ?? ''), { goalId: p.goalId as string | undefined }),
    'goals.list': () => jini.listGoals(),
    'goals.get': (p) => jini.getGoal(String(p.id)) ?? null,
    'goals.mindmap': (p) => {
      const g = jini.getGoal(String(p.id));
      return g ? toMindMap(g) : null;
    },
    'employees.list': () => jini.workforce.list(),
    'employees.create': (p) => {
      const e = jini.workforce.create({ name: String(p.name ?? ''), role: String(p.role ?? ''), instructions: p.instructions as string | undefined, skills: p.skills as string[] | undefined, mcpServers: p.mcpServers as string[] | undefined, permissions: p.permissions as string[] | undefined });
      jini.emitEvent({ type: 'employee.created', employee: e });
      return e;
    },
    'automations.list': () => jini.scheduler.list(),
    'automations.pause': (p) => jini.scheduler.pause(String(p.id)),
    'automations.resume': (p) => jini.scheduler.resume(String(p.id)),
    'automations.cancel': (p) => jini.scheduler.cancel(String(p.id)),
    'automations.run': (p) => jini.scheduler.runNow(String(p.id)),
    'audit.list': (p) => jini.store.listAudit(typeof p.limit === 'number' ? p.limit : 100),
    'skills.list': () => jini.skills.list().map(({ name, description }) => ({ name, description })),
    'mcp.list': () => jini.mcp.list(),
    'provider.get': () => jini.getProviderConfig(),
    'provider.set': (p) => jini.setProviderConfig({ kind: p.kind as never, baseUrl: p.baseUrl as string, apiKey: p.apiKey as string, model: p.model as string }),
    'permission.respond': (p) => {
      const r = pending.get(String(p.id));
      if (!r) return false;
      pending.delete(String(p.id));
      r(p.approved === true);
      return true;
    }
  };

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let authed = tokenOk(url.searchParams.get('token'), token);
    const authTimer = setTimeout(() => {
      if (!authed) ws.close(4401, 'unauthorized');
    }, 5000);
    authTimer.unref?.();
    if (authed) clients.add(ws);
    ws.on('message', async (raw) => {
      let msg: Rpc;
      try {
        msg = JSON.parse(raw.toString()) as Rpc;
      } catch {
        return send(ws, { error: { code: -32700, message: 'parse error' } });
      }
      if (!authed) {
        if (msg.method === 'auth' && tokenOk(String(msg.params?.token ?? ''), token)) {
          authed = true;
          clients.add(ws);
          return send(ws, { id: msg.id, result: { ok: true } });
        }
        send(ws, { id: msg.id, error: { code: 401, message: 'unauthorized' } });
        return ws.close(4401, 'unauthorized');
      }
      if (msg.method === 'auth') return send(ws, { id: msg.id, result: { ok: true } });
      const fn = msg.method ? methods[msg.method] : undefined;
      if (!fn) return send(ws, { id: msg.id, error: { code: -32601, message: `unknown method ${String(msg.method)}` } });
      try {
        send(ws, { id: msg.id, result: (await fn(msg.params ?? {})) ?? null });
      } catch (e) {
        send(ws, { id: msg.id, error: { code: -32000, message: (e as Error).message } });
      }
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      clients.delete(ws);
    });
  });

  const addr = wss.address();
  const port = typeof addr === 'object' && addr ? addr.port : (opts.port ?? 7777);
  return {
    port,
    host,
    token,
    close: async () => {
      off();
      jini.setApprover(undefined);
      pending.forEach((r) => r(false));
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((res) => wss.close(() => res()));
    }
  };
}

export { randomUUID };
