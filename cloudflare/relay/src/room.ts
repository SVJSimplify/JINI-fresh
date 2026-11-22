import { DurableObject } from 'cloudflare:workers';

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
}

type Role = 'desktop' | 'phone';

interface Attach {
  role: Role;
  last: number;
  wStart: number;
  wCount: number;
}

const MAX_FRAME = 262144;
const IDLE_MS = 15 * 60_000;
const RATE_WINDOW_MS = 10_000;
const RATE_MAX = 300;
const SIG = /^[A-Za-z0-9_-]{43}$/;
const DATA = /^d:\d{1,15}:[A-Za-z0-9_-]+$/;
const CTRL = /^\{"t":"(hello|welcome|reject)"/;
const OPEN = 1;

const CLOSE_BAD_FRAME = 4001;
const CLOSE_REVOKED = 4003;
const CLOSE_TOO_BIG = 4002;
const CLOSE_RATE = 4008;
const CLOSE_REPLACED = 4009;
const CLOSE_IDLE = 4010;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function safeCode(c: number): number {
  return c >= 3000 && c <= 4999 ? c : 1000;
}

const other = (r: Role): Role => (r === 'desktop' ? 'phone' : 'desktop');

export class Room extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private live(role: Role, except?: WebSocket): WebSocket[] {
    return this.ctx.getWebSockets(role).filter((s) => s !== except && s.readyState === OPEN);
  }

  private peer(role: Role, online: boolean): void {
    const m = JSON.stringify({ t: 'peer', online });
    for (const s of this.live(role)) {
      try {
        s.send(m);
      } catch {
        s.close(1011, 'send failed');
      }
    }
  }

  private async arm(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const role = url.searchParams.get('role');
    const sig = url.searchParams.get('sig') ?? '';
    if (role !== 'desktop' && role !== 'phone') return new Response('bad role', { status: 400 });
    if (!SIG.test(sig)) return new Response('bad sig', { status: 400 });
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('upgrade required', { status: 426 });
    if (await this.ctx.storage.get<boolean>('dead')) return new Response('gone', { status: 410 });
    // SECURITY: first connection per role pins its signature; later connections must present the same one, so a party that only learned the room id cannot take over an established role.
    const key = `sig:${role}`;
    const known = await this.ctx.storage.get<string>(key);
    if (known === undefined) await this.ctx.storage.put(key, sig);
    else if (!safeEqual(known, sig)) return new Response('forbidden', { status: 403 });

    for (const old of this.live(role)) {
      try {
        old.close(CLOSE_REPLACED, 'replaced');
      } catch {
        continue;
      }
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [role]);
    const att: Attach = { role, last: Date.now(), wStart: Date.now(), wCount: 0 };
    server.serializeAttachment(att);
    server.send(JSON.stringify({ t: 'peer', online: this.live(other(role)).length > 0 }));
    this.peer(other(role), true);
    await this.arm();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as Attach | null;
    if (!att) {
      ws.close(1011, 'state lost');
      return;
    }
    if (typeof message !== 'string') {
      ws.close(CLOSE_BAD_FRAME, 'text only');
      return;
    }
    if (message === 'ping') return;
    if (message.length > MAX_FRAME) {
      ws.close(CLOSE_TOO_BIG, 'frame too large');
      return;
    }
    const now = Date.now();
    if (now - att.wStart > RATE_WINDOW_MS) {
      att.wStart = now;
      att.wCount = 0;
    }
    att.wCount += 1;
    att.last = now;
    ws.serializeAttachment(att);
    if (att.wCount > RATE_MAX) {
      ws.close(CLOSE_RATE, 'rate limit');
      return;
    }
    if (!DATA.test(message) && !CTRL.test(message)) return;
    for (const s of this.live(other(att.role))) {
      try {
        s.send(message);
      } catch {
        s.close(1011, 'send failed');
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(safeCode(code), reason.slice(0, 100));
    } catch {
      void 0;
    }
    const att = ws.deserializeAttachment() as Attach | null;
    if (!att) return;
    if (att.role === 'desktop' && code === CLOSE_REVOKED) {
      await this.ctx.storage.put('dead', true);
      for (const s of this.live('phone')) s.close(CLOSE_REVOKED, 'revoked');
      return;
    }
    if (this.live(att.role, ws).length === 0) this.peer(other(att.role), false);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011, 'error');
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    let next = Infinity;
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attach | null;
      if (!a) continue;
      const exp = a.last + IDLE_MS;
      if (exp <= now) ws.close(CLOSE_IDLE, 'idle');
      else next = Math.min(next, exp);
    }
    if (next !== Infinity) await this.ctx.storage.setAlarm(next);
  }
}
