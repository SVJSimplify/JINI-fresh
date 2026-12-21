import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { cpus, totalmem, freemem } from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import type { PermissionRequest } from './contracts.js';
import type { Jini } from './orchestrator.js';
import { Pairing } from './pairing.js';
import { Tunnel } from './tunnel.js';
import type { DesktopCommand } from './desktop.js';
import { getKindConfig, listModels, maskKey, type ProviderKind } from './llm.js';
import { parseRecipe } from './agentkit.js';
import { toMindMap } from './visual.js';

export interface ServerOptions {
  port?: number;
  host?: string;
  token?: string;
  tunnel?: boolean;
  pairPort?: number;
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

const BRIDGE_METHODS = new Set(['browser.hello', 'browser.ping', 'browser.tabs']);

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of cpus()) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total };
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
  const bridgeSockets = new WeakSet<WebSocket>();
  const pending = new Map<string, (r: { approved: boolean; always?: boolean }) => void>();
  let pairing: Pairing | undefined;
  let tunnel: Tunnel | undefined;
  let prevCpu = cpuTimes();
  const send = (ws: WebSocket, m: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  };
  const broadcast = (m: unknown) => clients.forEach((c) => send(c, m));

  jini.setApprover((req: PermissionRequest) => {
    if (!clients.size && !pairing?.hasPeers()) return Promise.resolve(false);
    return new Promise<{ approved: boolean; always?: boolean }>((resolve) => {
      pending.set(req.id, resolve);
    });
  });
  const off = jini.onEvent((e) => {
    broadcast({ event: e });
    pairing?.broadcast({ event: e });
  });

  const bridgePort = (): number => {
    const a = wss.address();
    return typeof a === 'object' && a ? a.port : (opts.port ?? 7777);
  };
  const toCmd = (p: Record<string, unknown>): DesktopCommand => {
    const { action, cmd, ...rest } = p;
    const name = typeof cmd === 'string' ? cmd : typeof action === 'string' ? action : '';
    if (!name) throw new Error('desktop.act needs cmd');
    return { ...rest, cmd: name } as unknown as DesktopCommand;
  };
  const stats = () => {
    const now = cpuTimes();
    const dt = now.total - prevCpu.total;
    const di = now.idle - prevCpu.idle;
    prevCpu = now;
    const total = totalmem();
    return { cpu: dt > 0 ? Math.max(0, Math.min(100, Math.round((1 - di / dt) * 100))) : 0, ram: total > 0 ? (total - freemem()) / total : 0 };
  };
  const kindInfo = (k: ProviderKind) => {
    const s = getKindConfig(jini.store, k);
    return { configured: Boolean(s?.apiKey), baseUrl: s?.baseUrl ?? '', model: s?.model ?? '', apiKeyMasked: maskKey(s?.apiKey ?? '') };
  };

  const methods: Record<string, (p: Record<string, unknown>) => Promise<unknown> | unknown> = {
    handle: (p) => jini.handle(String(p.text ?? ''), { goalId: p.goalId as string | undefined, sessionId: typeof p.sessionId === 'string' ? p.sessionId : undefined }),
    'tools.list': () => jini.tools.catalog(),
    'freefall.status': () => ({ ...jini.freefall.getStatus(), enabled: jini.store.getSetting<boolean>('freefall.enabled') !== false, mode: jini.screenMode() }),
    'freefall.set': (p) => jini.setScreenControl(p.enabled === true, p.mode === 'guide' || p.mode === 'background' || p.mode === 'drive' ? p.mode : undefined),
    'memory.list': () => jini.memory.list(),
    'memory.forget': (p) => jini.memory.forget(String(p.query ?? '')),
    'sessions.list': () => ({ current: jini.currentSession().id, sessions: jini.sessions.list() }),
    'sessions.get': (p) => ({ session: jini.openSession(String(p.id ?? '')), messages: jini.sessions.messages(String(p.id ?? '')) }),
    'sessions.new': () => jini.newSession(),
    'sessions.rename': (p) => jini.sessions.rename(String(p.id ?? ''), String(p.title ?? '')),
    'sessions.delete': (p) => jini.sessions.delete(String(p.id ?? '')),
    'goals.list': () => jini.listGoals(),
    'goals.get': (p) => jini.getGoal(String(p.id)) ?? null,
    'goals.mindmap': (p) => {
      const g = jini.getGoal(String(p.id));
      return g ? toMindMap(g) : null;
    },
    mindmap: (p) => {
      const g = jini.getGoal(String(p.goalId ?? p.id));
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
    'mcp.list': async () => Promise.all(jini.mcp.list().map(async (m) => ({ ...m, ...(await jini.mcp.health(m.id).catch((e: Error) => ({ connected: false, error: e.message }))) }))),
    'mcp.add': (p) => {
      const id = String(p.id ?? p.name ?? '').trim().replace(/[^\w-]/g, '_');
      if (!id) throw new Error('name is required');
      const cfg = p.url
        ? { id, name: String(p.name ?? id), transport: 'http' as const, url: String(p.url), headers: (p.headers as Record<string, string>) ?? undefined }
        : { id, name: String(p.name ?? id), transport: 'stdio' as const, command: String(p.command ?? ''), args: Array.isArray(p.args) ? p.args.map(String) : [], env: (p.env as Record<string, string>) ?? undefined };
      if (cfg.transport === 'stdio' && !cfg.command) throw new Error('command or url is required');
      jini.addMcpServer(cfg);
      return jini.mcp.health(id);
    },
    'mcp.remove': (p) => jini.removeMcpServer(String(p.id ?? '')),
    'mcp.reconnect': async (p) => {
      await jini.mcp.disconnect(String(p.id ?? ''));
      return jini.mcp.health(String(p.id ?? ''));
    },
    'commands.list': () => jini.plugins.commands().map((c) => ({ name: c.name, description: c.description, source: c.plugin, argumentHint: c.argumentHint })),
    'plugins.list': () => jini.plugins.list(),
    'plugins.install': async (p) => {
      const info = await jini.plugins.install(String(p.source ?? ''));
      jini.reloadPlugins();
      return info;
    },
    'plugins.remove': (p) => {
      const ok = jini.plugins.remove(String(p.name ?? ''));
      jini.reloadPlugins();
      return ok;
    },
    'plugins.setEnabled': (p) => {
      jini.plugins.setEnabled(String(p.name ?? ''), p.enabled !== false);
      jini.reloadPlugins();
      return jini.plugins.list();
    },
    'permissions.rules': () => jini.broker.rules(),
    'permissions.setRule': (p) => {
      const effect = String(p.effect);
      if (effect !== 'allow' && effect !== 'ask' && effect !== 'deny') throw new Error('effect must be allow, ask or deny');
      return jini.broker.addRule({ id: p.id ? String(p.id) : undefined, tool: String(p.tool ?? '*'), match: p.match ? String(p.match) : undefined, effect });
    },
    'permissions.removeRule': (p) => jini.broker.removeRule(String(p.id ?? '')),
    'routines.list': () => jini.routines(),
    'routines.save': (p) => {
      const src = typeof p.recipe === 'string' ? parseRecipe(p.recipe, String(p.id ?? randomUUID())) : { id: String(p.id ?? randomUUID()), title: String(p.title ?? 'Routine'), instructions: String(p.instructions ?? ''), createdAt: Date.now() };
      if (!src.instructions.trim()) throw new Error('instructions are required');
      return jini.saveRoutine(src);
    },
    'routines.remove': (p) => jini.removeRoutine(String(p.id ?? '')),
    'routines.run': (p) => jini.runRoutine(String(p.id ?? ''), (p.values as Record<string, string>) ?? {}, p.sessionId ? String(p.sessionId) : undefined),
    'agent.engine.get': () => ({ engine: jini.store.getSetting<string>('agent.engine') ?? 'jini', mode: jini.agentMode(), fallbacks: (jini.store.getSetting<unknown[]>('provider.fallbacks') ?? []).length }),
    'agent.engine.set': (p) => {
      if (p.engine !== undefined) {
        if (p.engine !== 'jini' && p.engine !== 'cline') throw new Error('engine must be jini or cline');
        jini.store.setSetting('agent.engine', p.engine);
      }
      if (p.mode !== undefined) {
        if (p.mode !== 'act' && p.mode !== 'plan') throw new Error('mode must be act or plan');
        jini.store.setSetting('agent.mode', p.mode);
      }
      return { engine: jini.store.getSetting<string>('agent.engine') ?? 'jini', mode: jini.agentMode() };
    },
    'todos.get': (p) => jini.todos(String(p.sessionId ?? jini.currentSession().id)),
    'provider.get': () => jini.getProviderConfig(),
    'provider.set': (p) => {
      const kind: ProviderKind = p.kind === 'anthropic' ? 'anthropic' : 'openai-compatible';
      const saved = getKindConfig(jini.store, kind);
      const apiKey = typeof p.apiKey === 'string' && p.apiKey ? p.apiKey : (saved?.apiKey ?? '');
      return jini.setProviderConfig({ kind, baseUrl: String(p.baseUrl ?? ''), apiKey, model: String(p.model ?? '') });
    },
    'provider.kinds': () => {
      const active = jini.getProviderConfig();
      return { active: active.configured && active.kind ? active.kind : null, kinds: { 'openai-compatible': kindInfo('openai-compatible'), anthropic: kindInfo('anthropic') } };
    },
    'provider.models': (p) => {
      const kind: ProviderKind = p.kind === 'anthropic' ? 'anthropic' : 'openai-compatible';
      const saved = getKindConfig(jini.store, kind);
      const baseUrl = typeof p.baseUrl === 'string' && p.baseUrl ? p.baseUrl : (saved?.baseUrl ?? '');
      const apiKey = typeof p.apiKey === 'string' && p.apiKey ? p.apiKey : (saved?.apiKey ?? '');
      return listModels({ kind, baseUrl, apiKey });
    },
    'permission.respond': (p) => {
      const key = String(p.requestId ?? p.id);
      const r = pending.get(key);
      if (!r) return false;
      pending.delete(key);
      r({ approved: p.approved === true, always: p.always === true });
      return true;
    },
    'browser.status': () => ({ ...jini.browser.status(), bridgeToken: jini.bridgeToken, bridgePort: bridgePort(), extensionDir: process.env.JINI_EXTENSION_DIR ?? null }),
    'browser.run': (p) => jini.browser.run(p),
    'desktop.apps': () => jini.desktop.apps('user'),
    'desktop.windows': () => jini.desktop.windows('user'),
    'desktop.act': async (p) => {
      const r = await jini.desktop.run(toCmd(p), 'user');
      if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
      return r.result;
    },
    'capabilities.search': (p) => jini.capabilities.search(String(p.query ?? '')),
    'capabilities.install': (p) => jini.capabilities.install(String(p.id ?? '')),
    'capabilities.list': () => jini.capabilities.list(),
    'capabilities.remove': (p) => jini.capabilities.remove(String(p.id ?? '')),
    'pairing.start': () => needPairing().start(),
    'pairing.tunnel': () => (tunnel ? tunnel.status() : { state: 'off', changed: false }),
    'pairing.devices': () => needPairing().devices(),
    'pairing.revoke': async (p) => {
      await needPairing().revoke(String(p.id ?? ''));
      return { ok: true };
    },
    'extensions.list': () => jini.extensions.list(),
    'extensions.generate': (p) => jini.extensions.generate(String(p.prompt ?? ''), typeof p.id === 'string' ? p.id : undefined),
    'extensions.rollback': (p) => jini.extensions.rollback(String(p.id ?? '')),
    'extensions.remove': (p) => ({ ok: jini.extensions.remove(String(p.id ?? '')) }),
    'extensions.source': (p) => jini.extensions.source(String(p.id ?? ''), typeof p.version === 'number' ? p.version : undefined),
    'system.stats': () => stats()
  };
  const needPairing = (): Pairing => {
    if (!pairing) throw new Error('pairing unavailable');
    return pairing;
  };
  if (opts.tunnel ?? true) {
    tunnel = new Tunnel({ store: jini.store, port: opts.pairPort ?? Number(process.env.JINI_PAIR_PORT ?? 7778), cloudflared: process.env.JINI_CLOUDFLARED, hasDevices: () => (pairing?.devices().length ?? 0) > 0 });
    tunnel.onStatus((s) => jini.emitEvent({ type: 'tunnel.status', state: s.state, url: s.url, changed: s.changed, error: s.error }));
  }
  pairing = new Pairing({
    tunnel,
    store: jini.store,
    broker: jini.broker,
    handler: async (method, params) => {
      const fn = methods[method];
      if (!fn) throw new Error(`unknown method ${method}`);
      const r = await fn(params);
      if (method === 'browser.status' && r && typeof r === 'object') {
        const { bridgeToken: _t, ...rest } = r as Record<string, unknown>;
        return rest;
      }
      return r;
    }
  });
  pairing.onEvent((e) => {
    if (e.type === 'device.paired') tunnel?.clearChanged();
    jini.emitEvent(e);
  });
  pairing.init();

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let authed = tokenOk(url.searchParams.get('token'), token);
    const authTimer = setTimeout(() => {
      if (!authed && !bridgeSockets.has(ws)) ws.close(4401, 'unauthorized');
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
      // SECURITY: the browser extension authenticates with its own bridge token inside browser.hello, never with the control token.
      if (msg.method === 'browser.hello' || (typeof msg.method === 'string' && BRIDGE_METHODS.has(msg.method) && bridgeSockets.has(ws)) || (msg.method === undefined && bridgeSockets.has(ws))) {
        if (msg.method === 'browser.hello') bridgeSockets.add(ws);
        return jini.browser.handleMessage(ws, raw.toString());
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
      jini.browser.handleClose(ws);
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
      pairing?.close();
      await tunnel?.close();
      jini.setApprover(undefined);
      pending.forEach((r) => r({ approved: false }));
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((res) => wss.close(() => res()));
    }
  };
}

export { randomUUID };
