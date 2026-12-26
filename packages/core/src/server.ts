import type { ActiveDo } from './active.js';
import type { CardAct } from './cards.js';
import { CITIES } from './globe-cities.js';
import { LAYERS, type LayerId } from './globe-layers.js';
import { setFlightKey } from './globe-planes.js';
import { windyAt } from './globe-video.js';
import type { Hand } from './own-browser.js';
import { Sentences } from './speech/talk.js';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { cpus, totalmem, freemem } from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import type { PermissionRequest } from './contracts.js';
import type { Jini } from './orchestrator.js';
import { Pairing } from './pairing.js';
import { Tunnel } from './tunnel.js';
import type { DesktopCommand } from './desktop.js';
import { getKindConfig, listModels, maskKey, type ProviderKind } from './llm.js';
import { activity } from './activity.js';
import { parseRecipe } from './agentkit.js';
import { describeSchedule, nextRun } from './scheduler.js';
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

function need(v: unknown, name: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${name} is required`);
  return v;
}

interface Rpc {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

/**
 * What a paired phone may call. Everything else (adding MCP servers, plugins, permission
 * rules, screen control, pairing) changes what can run on the PC and stays on the PC.
 */
export const PHONE_METHODS = new Set([
  'handle', 'jobs.list', 'jobs.stop', 'stop.everything', 'talk.state', 'turn.cancel', 'turns.active', 'tools.list', 'sessions.list', 'sessions.get', 'sessions.new',
  'goals.list', 'goals.get', 'goals.mindmap', 'mindmap', 'employees.list', 'todos.get',
  'automations.list', 'automations.pause', 'automations.resume', 'automations.cancel',
  'audit.list', 'provider.get', 'provider.set', 'permission.respond', 'browser.status', 'system.stats'
]);

/** Pages that may open the control socket: Jini's own window, a local dev server, or a browser extension. */
export function originOk(origin: string | undefined): boolean {
  if (!origin) return true;
  return /^(tauri:\/\/localhost|https?:\/\/tauri\.localhost|https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|(chrome|moz|edge)-extension:\/\/[\w-]+)$/i.test(origin);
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

const layerId = (v: unknown): LayerId => {
  if (typeof v !== 'string' || !(v in LAYERS)) throw new Error('There is no such layer');
  return v as LayerId;
};

export async function startServer(jini: Jini, opts: ServerOptions = {}): Promise<RunningServer> {
  // SECURITY: loopback-only bind; every connection must present the random pairing token before any method runs.
  const host = opts.host ?? '127.0.0.1';
  const token = opts.token ?? randomBytes(24).toString('hex');
  // SECURITY: any web page can reach a loopback port, so pages from other sites are refused before they can send anything.
  const wss = new WebSocketServer({ host, port: opts.port ?? 7777, maxPayload: 112 * 1024 * 1024, verifyClient: (i: { origin?: string }) => originOk(i.origin) });
  await new Promise<void>((res, rej) => {
    wss.once('listening', res);
    wss.once('error', rej);
  });
  const clients = new Set<WebSocket>();
  const bridgeSockets = new WeakSet<WebSocket>();
  const pending = new Map<string, { req: PermissionRequest; answer: (r: { approved: boolean; reason?: string; always?: boolean }) => void }>();
  let pairing: Pairing | undefined;
  let tunnel: Tunnel | undefined;
  let prevCpu = cpuTimes();
  const send = (ws: WebSocket, m: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  };
  const broadcast = (m: unknown) => clients.forEach((c) => send(c, m));

  jini.setApprover((req: PermissionRequest) => {
    // Work in the background can wait for a window to open. A reply in a chat cannot.
    if (!clients.size && !pairing?.hasPeers() && !req.actor.startsWith('job:')) return Promise.resolve({ approved: false, reason: 'Jini was not open to ask you' });
    return new Promise<{ approved: boolean; reason?: string; always?: boolean }>((answer) => {
      pending.set(req.id, { req, answer });
    });
  });
  jini.windowsOpen = () => clients.size;
  const off = jini.onEvent((e) => {
    // Answered, timed out or withdrawn: it can no longer be answered.
    if (e.type === 'permission.decided') pending.delete(e.request.id);
    broadcast({ event: e });
    // What stands in a terminal of the PC stays on the PC.
    if (!e.type.startsWith('shell') && e.type !== 'cards.changed' && e.type !== 'globe.changed' && e.type !== 'active.changed' && e.type !== 'ui.ask') pairing?.broadcast({ event: e });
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

  // Pages in Jini's own browser, as pictures. They go only to the window that looks on, never to a phone.
  const looking = new Map<WebSocket, Map<string, { by: string; stop: () => void }>>();
  const lookAway = (ws: WebSocket, key?: string) => {
    const mine = looking.get(ws);
    for (const [k, x] of mine ?? []) if (!key || k === key) (x.stop(), mine!.delete(k));
    if (!mine?.size) looking.delete(ws);
  };
  jini.onDoing = (d) => looking.forEach((keys, ws) => keys.has(d.key) && send(ws, { event: { type: 'page.doing', ...d } }));

  // The window that has the microphone. Sound and what was heard go only there, never to a phone or another window.
  let mic: WebSocket | undefined;
  jini.voiceOut = {
    emit: (e) => mic && send(mic, { event: e }),
    play: (id, pcm, rate) => {
      if (!mic || mic.readyState !== mic.OPEN) return;
      const head = Buffer.alloc(8);
      head.writeUInt32LE(id, 0);
      head.writeUInt32LE(rate, 4);
      mic.send(Buffer.concat([head, pcm]));
    }
  };
  const micOff = (ws?: WebSocket) => {
    if (ws && ws !== mic) return;
    jini.talk.stop();
    mic = undefined;
  };
  // The window whose microphone waits for "Hey Jini". The last half second is kept, so that what was said in one
  // breath with the name is not lost. It never leaves this process unless the name was heard.
  /** The window that says what is pointed at. When it goes, nobody points any more. */
  let pointing: WebSocket | undefined;
  let waiting: WebSocket | undefined;
  let recent: Buffer[] = [];
  jini.onWoke = () => {
    if (!waiting || jini.talk.on()) return;
    const ready = jini.speech.installed();
    send(waiting, { event: { type: 'voice.woke', ready } });
    if (!ready) return;
    mic = waiting;
    void jini.talk.start('talk', jini.currentSession().id, { before: recent.splice(0) }).catch((e: Error) => mic && send(mic, { event: { type: 'voice.error', message: e.message } }));
  };
  const waitOff = (ws?: WebSocket) => {
    if (ws && ws !== waiting) return;
    waiting = undefined;
    recent = [];
    jini.wake.rest();
  };

  const methods: Record<string, (p: Record<string, unknown>, from?: 'pc' | 'phone', ws?: WebSocket) => Promise<unknown> | unknown> = {
    handle: (p, from) => jini.handle(need(p.text, 'text'), { mine: from !== 'phone', goalId: p.goalId as string | undefined, sessionId: typeof p.sessionId === 'string' ? p.sessionId : undefined, files: Array.isArray(p.files) ? p.files.map(String) : undefined }),
    'files.attach': (p) => jini.attached.add(need(p.name, 'name'), Buffer.from(need(p.data, 'data'), 'base64')),
    'files.detach': (p) => (jini.attached.drop(need(p.id, 'id')), true),
    // Work in the background and its plans.
    'jobs.list': (p) => jini.jobs.list(typeof p.sessionId === 'string' ? p.sessionId : undefined).filter((j) => j.state !== 'stopped' || j.steps.length > 0),
    'jobs.stop': (p) => jini.stopJobs([need(p.id, 'id')]) > 0,
    'jobs.tell': (p) => jini.tellJob(need(p.id, 'id'), need(p.text, 'text')),
    // Set while the person types or speaks, so news waits for a pause.
    // Getting ready: a language model, and everything else Jini can use.
    'setup.services': () => jini.setup.services(),
    'setup.use': (p) => jini.setup.use(need(p.service, 'service'), String(p.key ?? ''), typeof p.model === 'string' ? p.model : undefined),
    'reach.list': () => (jini.coders.freshen(), jini.setup.reach()),
    'reach.get': (p) => jini.setup.getCoder(need(p.coder, 'coder') as never),
    'reach.signIn': async (p) => {
      if (p.coder) return jini.setup.signInCoder(String(p.coder) as never);
      await jini.own.show(/^https?:/i.test(String(p.url ?? '')) ? String(p.url) : `https://${String(p.url ?? 'www.google.com')}`);
      return 'The window is open. Sign in there, then close it.';
    },
    // The bar over everything.
    'live.do': (p) => jini.liveDo(need(p.text, 'text')),
    'commands.running': () => jini.terminal.list(),
    'commands.stop': (p) => jini.terminal.kill(need(p.id, 'id')),
    'live.stop': () => (jini.liveStop(), true),
    // Jini's own ears and voice.
    'voice.status': () => ({ ...jini.speech.status(), style: jini.voiceStyle(), cloud: jini.speech.state(), wake: jini.wake.status() }),
    'voice.wake': (p) => jini.wake.turn(p.on === true),
    'voice.wait': (p, from, ws) => {
      if (from === 'phone' || !ws) throw new Error('The microphone of the PC is used on the PC.');
      if (p.on !== true) return waitOff(ws), false;
      if (!jini.wake.status().on || !jini.wake.listen()) return false;
      waiting = ws;
      return true;
    },
    // A service on the internet instead of the models on this PC. Keys only travel inwards.
    'voice.connect': (p) => jini.speech.connect(p.service, String(p.key ?? ''), p.custom),
    'voice.here': () => jini.speech.useHere(),
    'voice.forgetKey': (p) => jini.speech.forget(p.service),
    'voice.choose': (p) => jini.speech.choose(p),
    'voice.voices': () => jini.speech.voices(),
    'voice.install': () => (void jini.speech.install(), jini.speech.status()),
    // Getting ready before the button is pressed.
    'voice.warm': () => (jini.speech.installed() ? jini.speech.wake().then(() => true, () => false) : false),
    'voice.cancel': () => (jini.speech.cancel(), true),
    'voice.style': (p) => jini.setVoiceStyle({ ...(typeof p.sid === 'number' ? { sid: p.sid } : {}), ...(typeof p.speed === 'number' ? { speed: p.speed } : {}) }),
    'voice.start': async (p, from, ws) => {
      if (from === 'phone' || !ws) throw new Error('The microphone of the PC is used on the PC.');
      if (mic && mic !== ws) micOff();
      mic = ws;
      await jini.talk.start(p.mode === 'talk' ? 'talk' : 'dictate', typeof p.sessionId === 'string' ? p.sessionId : jini.currentSession().id);
      return true;
    },
    'voice.stop': (_p, _f, ws) => (micOff(ws), true),
    'voice.commit': (_p, _f, ws) => (ws === mic && jini.talk.commit(), true),
    'voice.playing': (p, _f, ws) => (ws === mic && jini.talk.played(p.on === true), true),
    // Something read aloud, with or without a conversation.
    'voice.say': async (p, from, ws) => {
      if (from === 'phone' || !ws) throw new Error('Reading aloud works on the PC.');
      if (mic && mic !== ws && jini.talk.on()) return false;
      mic = ws;
      await jini.speech.wake();
      for (const s of [...new Sentences().add(`${need(p.text, 'text').slice(0, 6000)}\n`)]) jini.talk.say(s);
      return true;
    },
    'voice.hush': (_p, _f, ws) => (ws === mic && jini.talk.hush(), true),
    // Connect a service by name or address, sign in to it, or give it a key.
    'connect.known': () => jini.connector.known(),
    'connect.run': (p) => jini.connector.connect(need(p.what, 'what')),
    'connect.signIn': (p) => jini.connector.signIn(need(p.id, 'id')),
    'connect.key': (p) => jini.connector.setKey(need(p.id, 'id'), need(p.key, 'key')),
    'reach.addPlugin': (p) => jini.setup.addPlugin(need(p.name, 'name')),
    'activity.list': () => activity(jini.store.listAudit(1200) as never),
    'undo.list': () => jini.undo.list().filter((u) => !u.undone).slice(0, 12),
    'undo.run': (p) => ({ say: jini.putBack(typeof p.id === 'number' ? p.id : undefined) }),
    'stop.everything': () => jini.stopEverything(),
    'memory.forgetAll': () => jini.forgetAll(),
    'memory.ways': (p) => ({ on: typeof p.on === 'boolean' ? jini.setWays(p.on) : jini.waysOn() }),
    'memory.learned': () => jini.fabric.list('howto').sort((a, b) => b.usedAt - a.usedAt).map(({ id, name, usedAt, data }) => ({ id, name, usedAt, data })),
    'talk.state': (p) => jini.setTalking(p.busy === true),
    // A yes or no in words, for a voice. It never reaches the model.
    'approvals.say': (p) => ({ answer: jini.broker.answerInWords(need(p.text, 'text')) ?? null }),
    'approvals.style': (p) => ({ more: typeof p.more === 'boolean' ? jini.setAsksMore(p.more) : jini.asksMore() }),
    'turn.cancel': (p) => jini.cancelTurn(typeof p.sessionId === 'string' ? p.sessionId : undefined),
    'turns.active': () => jini.activeTurns(),
    'tools.list': () => jini.tools.catalog(),
    'freefall.status': () => ({ ...jini.freefall.getStatus(), enabled: jini.screenControlOn(), mode: jini.screenMode(), pointer: jini.pointerOn() }),
    'freefall.pointer': (p) => jini.setPointer(p.on === true),
    'freefall.set': (p) => jini.setScreenControl(p.enabled === true, p.mode === 'look' || p.mode === 'background' || p.mode === 'drive' ? p.mode : undefined),
    'memory.list': () => jini.known(),
    'memory.restore': (p) => jini.memory.restore(need(p.id, 'id')),
    'memory.change': (p) => jini.changeFact(need(p.id, 'id'), need(p.value, 'value')),
    'memory.forget': (p) => jini.memory.forget(String(p.query ?? '')),
    // The Memory screen. On the PC only: phones are not on the list of methods below.
    'fabric.map': () => {
      jini.syncFabric();
      return { ...jini.fabric.map(), counts: jini.fabric.counts(), learning: jini.learningOn() };
    },
    'fabric.about': (p) => {
      const a = jini.fabric.about(need(p.id, 'id'));
      return a && { ...a, facts: jini.known(a.facts) };
    },
    'fabric.search': (p) => jini.lookUp(need(p.query, 'query')),
    'fabric.forget': (p) => jini.fabric.forget(need(p.id, 'id')),
    'fabric.setNote': (p) => jini.fabric.setNote(need(p.id, 'id'), String(p.note ?? '')),
    'memory.forgetOne': (p) => jini.memory.forgetOne(need(p.id, 'id')),
    'memory.setLearning': (p) => {
      jini.setLearning(p.on === true);
      return { learning: jini.learningOn() };
    },
    'search.get': () => ({ exa: maskKey(jini.searchKeys().exa ?? ''), parallel: maskKey(jini.searchKeys().parallel ?? '') }),
    'search.set': (p) => {
      if (p.service !== 'exa' && p.service !== 'parallel') throw new Error('service must be exa or parallel');
      jini.setSearchKey(p.service, String(p.key ?? ''));
      return { exa: maskKey(jini.searchKeys().exa ?? ''), parallel: maskKey(jini.searchKeys().parallel ?? '') };
    },
    news: () => jini.news(),
    'sessions.list': () => ({ current: jini.currentSession().id, sessions: jini.sessions.list(300).map((s) => (s.kind === 'chat' ? { ...s, state: jini.channels.view(s).state } : jini.channels.view(s))) }),
    'sessions.seen': (p) => (jini.sessions.about(need(p.id, 'id'), { seenAt: Date.now() }), true),
    'channels.make': (p) => jini.channels.create({ name: need(p.name, 'name'), purpose: typeof p.purpose === 'string' ? p.purpose : undefined, folder: typeof p.folder === 'string' ? p.folder : undefined }),
    'channels.change': (p) => jini.channels.change(need(p.id, 'id'), { name: typeof p.name === 'string' ? p.name : undefined, purpose: typeof p.purpose === 'string' ? p.purpose : undefined, folder: typeof p.folder === 'string' ? p.folder : undefined }),
    'channels.move': (p) => (jini.channels.move(need(p.id, 'id'), p.to === 'channel' ? 'channel' : 'chat'), true),
    'sessions.get': (p) => {
      const session = jini.sessions.get(need(p.id, 'id'));
      if (!session) throw new Error('that chat no longer exists');
      return { session, messages: jini.sessions.messages(session.id), foldedUpTo: jini.sessions.summary(session.id)?.upto };
    },
    // Same, and makes it the current chat.
    'sessions.open': (p) => ({ session: jini.openSession(need(p.id, 'id')), messages: jini.sessions.messages(String(p.id)), foldedUpTo: jini.sessions.summary(String(p.id))?.upto }),
    'sessions.new': () => jini.newSession(),
    'sessions.rename': (p) => jini.sessions.rename(need(p.id, 'id'), need(p.title, 'title')),
    'sessions.delete': (p) => jini.deleteSession(need(p.id, 'id')),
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
    'employees.update': (p) =>
      jini.updateAgent(need(p.id, 'id'), {
        name: typeof p.name === 'string' ? p.name.trim() : undefined,
        role: typeof p.role === 'string' ? p.role.trim() : undefined,
        instructions: typeof p.instructions === 'string' ? p.instructions : undefined,
        status: p.status === 'idle' || p.status === 'disabled' ? p.status : undefined
      }),
    'employees.remove': (p) => jini.removeAgent(need(p.id, 'id')),
    'coders.list': () => (jini.coders.freshen(), jini.coders.list()),
    'coders.check': (p) => {
      const id = jini.coders.find(need(p.id, 'id'));
      if (!id) throw new Error('no such coding agent');
      return jini.coders.check(id, 'user');
    },
    'coders.stop': (p) => jini.stopRun(need(p.runId, 'runId')),
    // Which programs may be started is decided at the PC: phones are not on the list of methods below.
    'coders.add': (p) => jini.addCoder(need(p.name, 'name'), need(p.line, 'line')),
    'coders.remove': (p) => jini.removeCoder(need(p.id, 'id')),
    // The workshop. Pictures of a model come back from the window that drew it.
    'workshop.list': () => ({ items: jini.workshop.list(), current: jini.workshop.current }),
    'workshop.get': (p) => jini.workshop.get(need(p.id, 'id')) ?? null,
    'workshop.file': (p) => {
      const f = jini.workshop.file(need(p.id, 'id'));
      return f ? Buffer.from(f).toString('base64') : null;
    },
    'workshop.bring': (p) => jini.workshop.bring(need(p.name, 'name'), Buffer.from(need(p.data, 'data'), 'base64')),
    'workshop.remove': (p) => jini.workshop.remove(need(p.id, 'id')),
    'workshop.back': (p) => jini.workshop.back(need(p.id, 'id')) ?? null,
    'workshop.keep': (p) => jini.keepPicture(need(p.name, 'name'), need(p.picture, 'picture')),
    'workshop.at': (p) => ((jini.workshop.current = need(p.id, 'id')), true),
    // Tripo, with the user's own key. It only travels inwards.
    'sculpt.status': () => jini.sculptor.status(),
    'sculpt.connect': (p) => jini.sculptor.connect(need(p.key, 'key')),
    'sculpt.forget': () => jini.sculptor.forget(),
    // What the user looks at and points at, so that "this" means something.
    'workshop.point': (p, from, ws) => (from === 'phone' ? false : ((pointing = ws), jini.shopTalk.see(typeof p.id === 'string' ? p.id : undefined, typeof p.part === 'string' ? p.part.slice(0, 40) : undefined), true)),
    'workshop.seen': (p) => {
      const size = Array.isArray(p.size) && p.size.length === 3 ? (p.size.map(Number) as [number, number, number]) : undefined;
      jini.workshop.seen(need(p.id, 'id'), { picture: typeof p.picture === 'string' && p.picture.length < 3_000_000 ? Buffer.from(p.picture, 'base64') : undefined, loose: Array.isArray(p.loose) ? p.loose.map((x) => String(x).slice(0, 40)).slice(0, 40) : [], size });
      return true;
    },
    // Terminals the user shares with Jini. On the PC only.
    'shells.list': () => jini.shells.list(),
    'shells.goOn': (p) => {
      const s = jini.shells.list().find((x) => x.id === p.id);
      // Its last conversation is still open here, and two in one would write over each other.
      if (s) jini.coders.letGo(s.folder);
      return jini.shells.goOn(need(p.id, 'id'));
    },
    'shells.open': (p) => jini.shells.open({ folder: typeof p.folder === 'string' ? p.folder : undefined, shell: p.shell === 'cmd' || p.shell === 'bash' || p.shell === 'powershell' ? p.shell : undefined, by: 'you', cols: Number(p.cols), rows: Number(p.rows) }),
    'shells.past': (p) => jini.shells.past(need(p.id, 'id')),
    'shells.write': (p) => jini.shells.write(need(p.id, 'id'), String(p.data ?? '')),
    'shells.size': (p) => (jini.shells.resize(need(p.id, 'id'), Number(p.cols), Number(p.rows)), true),
    'shells.name': (p) => (jini.shells.rename(need(p.id, 'id'), need(p.name, 'name')), true),
    'shells.close': (p) => jini.shells.close(need(p.id, 'id')),
    'trust.list': () => jini.trust.folders(),
    'trust.add': (p) => jini.trust.add(need(p.folder, 'folder')),
    'trust.remove': (p) => jini.trust.remove(need(p.folder, 'folder')),
    'agents.board': () => jini.board(),
    'agents.give': (p) => jini.giveWork(need(p.who, 'who'), need(p.task, 'task'), typeof p.folder === 'string' ? p.folder : undefined, p.again === true),
    'agents.outside': (p) => {
      if (typeof p.on === 'boolean') jini.store.setSetting('agents.outside', p.on);
      return { on: jini.store.getSetting<boolean>('agents.outside') !== false };
    },
    'look.get': () => jini.look(),
    'look.set': (p) => jini.setLook(p.patch),
    'runs.of': (p) => jini.runs.of(need(p.who, 'who'), 20),
    'runs.running': () => jini.runs.running(),
    'automations.list': () => jini.scheduler.list().map((a) => ({ ...a, when: describeSchedule(a.schedule), nextRun: a.enabled ? nextRun(a, Date.now()) : undefined })),
    'automations.pause': (p) => jini.scheduler.pause(String(p.id)),
    'automations.resume': (p) => jini.scheduler.resume(String(p.id)),
    'automations.cancel': (p) => jini.scheduler.cancel(String(p.id)),
    'automations.run': (p) => jini.scheduler.runNow(String(p.id)),
    'audit.list': (p) => jini.store.listAudit(typeof p.limit === 'number' ? p.limit : 100),
    'skills.list': () => jini.skills.list().map(({ name, description }) => ({ name, description })),
    'mcp.list': async () => Promise.all(jini.mcp.list().map(async (m) => ({ ...m, ...(await jini.mcp.health(m.id).catch((e: Error) => ({ connected: false, error: e.message }))) }))),
    'mcp.add': async (p) => {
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
    'plugins.failures': () => jini.plugins.failures(),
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
    'plugins.setValues': async (p) => {
      const v = p.values && typeof p.values === 'object' ? Object.fromEntries(Object.entries(p.values as Record<string, unknown>).map(([k, x]) => [k, String(x ?? '')])) : {};
      await jini.setPluginValues(need(p.name, 'name'), v);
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
    'provider.set': (p, from) => {
      const kind: ProviderKind = p.kind === 'anthropic' ? 'anthropic' : 'openai-compatible';
      const saved = getKindConfig(jini.store, kind);
      const apiKey = typeof p.apiKey === 'string' && p.apiKey ? p.apiKey : (saved?.apiKey ?? '');
      return jini.setProviderConfig({ kind, baseUrl: String(p.baseUrl ?? ''), apiKey, model: String(p.model ?? '') }, from === 'phone' ? 'phone' : 'user', from !== 'phone');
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
      r.answer({ approved: p.approved === true, always: p.always === true });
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
    'pairing.start': () => needPairing().start(true),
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
    'system.stats': () => stats(),
    // What the check does, it does as the user: a phone may look, not start it.
    'check.state': () => jini.checkup.state(),
    'check.start': (p, from) => {
      if (from === 'phone') throw new Error('Start the check on the PC');
      return jini.checkup.start(p.kind === 'full' ? 'full' : 'quick', Array.isArray(p.only) ? p.only.map(String) : undefined);
    },
    'check.stop': () => (jini.checkup.stop(), true),
    'check.report': (p) => ({
      text: jini.checkup.report({
        version: typeof p.version === 'string' ? p.version.slice(0, 40) : undefined,
        window: Array.isArray(p.window) ? p.window.slice(0, 20).map(String) : undefined,
        mine: Array.isArray(p.mine) ? (p.mine as { name?: unknown; ok?: unknown; note?: unknown }[]).slice(0, 30).map((x) => ({ name: String(x.name ?? '').slice(0, 120), ...(typeof x.ok === 'boolean' ? { ok: x.ok } : {}), ...(x.note ? { note: String(x.note) } : {}) })) : undefined
      })
    }),
    'profile.get': () => ({ callMe: jini.callMe() }),
    'profile.set': (p) => ({ callMe: jini.setCallMe(String(p.callMe ?? '')) }),
    // Links in replies open in the person's own browser, not inside Jini's window.
    'cards.list': () => jini.cards.list(),
    'cards.act': (p) => jini.cards.act(need(p.act, 'act') as CardAct, { id: need(p.id, 'id'), n: typeof p.n === 'number' ? p.n : undefined }),
    'cards.shut': (p) => jini.cards.shut(need(p.id, 'id')),
    'cards.data': (p) => jini.cards.data(need(p.id, 'id'), typeof p.n === 'number' ? p.n : 0),
    'page.watch': (p, from, ws) => {
      if (from === 'phone' || !ws) throw new Error('This is shown on the PC only.');
      const key = need(p.key, 'key');
      const by = String(p.by ?? '');
      // A small view that makes way for a big one says goodbye after the big one has begun. That one is not meant.
      if (p.on !== true && looking.get(ws)?.get(key)?.by !== by) return false;
      lookAway(ws, key);
      if (p.on !== true) return false;
      const stop = jini.own.watch(key, (f) => send(ws, { event: { type: 'page.frame', ...f } }), p.big === true ? 45 : 160);
      looking.set(ws, (looking.get(ws) ?? new Map<string, { by: string; stop: () => void }>()).set(key, { by, stop }));
      return true;
    },
    'page.hand': (p, from) => {
      if (from === 'phone') throw new Error('This is done on the PC only.');
      return jini.own.hand(need(p.key, 'key'), p.hand as Hand).then(() => true);
    },
    'page.live': (p) => jini.cards.live(jini.currentSession().id, need(p.url, 'url')),
    // The globe. A layer is fetched only when the window asks for it.
    'globe.state': () => ({ state: jini.globe.state, home: jini.globe.home(), layers: Object.entries(LAYERS).map(([id, l]) => ({ id, label: l.label, keep: l.keep })), ships: maskKey(jini.store.getSetting<string>('globe.aisKey') ?? ''), flight: maskKey(jini.store.getSetting<string>('globe.flightKey') ?? ''), windy: maskKey(jini.store.getSetting<string>('globe.windyKey') ?? ''), towns: CITIES.map((c) => ({ name: c.name, lat: c.lat, lon: c.lon })) }),
    'active.list': () => jini.active.items(),
    'active.do': (p) => jini.active.act(need(p.id, 'id'), need(p.do, 'do') as ActiveDo, typeof p.to === 'number' ? p.to : undefined).then(() => true),
    'app.stay': (p) => {
      if (p.mode === 'auto' || p.mode === 'always' || p.mode === 'never') jini.store.setSetting('app.stay', p.mode);
      return jini.stay();
    },
    'globe.mine': () => jini.globe.mine(),
    'globe.forget': (p) => (p.kind === 'person' ? jini.globe.removePerson(need(p.id, 'id')) : p.kind === 'trip' ? jini.globe.removeTrip(need(p.id, 'id')) : jini.globe.unwatch(need(p.id, 'id'))),
    'globe.history': (p) => jini.globe.history(typeof p.most === 'number' ? p.most : undefined),
    'globe.data': (p) => jini.globe.data(layerId(p.layer), typeof p.most === 'number' ? p.most : undefined),
    'globe.toggle': (p) => (jini.globe.toggle(layerId(p.layer), p.on === true), true),
    'globe.do': async (p) => {
      if (p.what === 'clear') jini.globe.clear();
      else if (p.what === 'boxes') jini.globe.boxes();
      else if (p.what === 'wall') jini.globe.wallOff();
      else if (p.what === 'tour') return jini.globe.showRound(typeof p.name === 'string' && p.name.trim() ? [p.name.trim()] : []);
      else if (p.what === 'next') jini.globe.tour.go(1);
      else if (p.what === 'back') jini.globe.tour.go(-1);
      else if (p.what === 'hold') jini.globe.tour.hold(p.on !== false);
      else if (p.what === 'end') jini.globe.tour.end();
      else if (p.what === 'time') return jini.globe.toTime(Number(p.ago) || 0, Number(p.speed) || 0);
      else if (p.what === 'now') jini.globe.toNow();
      else if (p.what === 'cameras') return jini.globe.watchCameras([]);
      else if (p.what === 'context') return jini.globe.context();
      else if (p.what === 'before') return jini.globe.backAsItWas();
      else if (p.what === 'earth') return jini.globe.earth();
      else if (p.what === 'sky') {
        const at = p.at as { lat?: unknown; lon?: unknown } | undefined;
        return jini.globe.skyOver(typeof p.name === 'string' ? p.name : undefined, typeof at?.lat === 'number' && typeof at.lon === 'number' ? { lat: at.lat, lon: at.lon } : undefined);
      } else if (p.what === 'fly') return (await jini.globe.flyTo(need(p.name, 'name'))) ?? Promise.reject(new Error(`There is no ${String(p.name)} on the map`));
      else if (p.what === 'follow') jini.globe.stay(typeof p.name === 'string' ? p.name : undefined);
      else if (p.what === 'home') return jini.globe.setHome(need(p.name, 'name'));
      return true;
    },
    'globe.point': (p, from) => (from === 'phone' ? false : (jini.globe.look(p as unknown as Parameters<typeof jini.globe.look>[0]), true)),
    'globe.shipKey': (p) => (jini.store.setSetting('globe.aisKey', String(p.key ?? '').trim().slice(0, 80)), true),
    // Asked once with it, so that a wrong key is not found out only later.
    'globe.flightKey': (p) => {
      const key = String(p.key ?? '').trim().slice(0, 200);
      if (key && !/^[\x21-\x7e]+$/.test(key)) throw new Error('That does not look like a key. Copy it again, complete and without spaces.');
      jini.store.setSetting('globe.flightKey', key);
      setFlightKey(key);
      return true;
    },
    'globe.windyKey': async (p) => {
      const key = String(p.key ?? '').trim().slice(0, 120);
      if (key) await windyAt(jini.webFetch, key, { name: 'Paris', lat: 48.8566, lon: 2.3522 });
      jini.store.setSetting('globe.windyKey', key);
      return true;
    },
    'globe.trip': (p) => jini.globe.trip(need(p.call, 'call'), { lat: Number(p.lat), lon: Number(p.lon), fast: Number(p.fast) || undefined }),
    'globe.street': async (p) => {
      if (p.what === 'off') return jini.globe.streetOff(), true;
      if (p.what === 'step') return jini.globe.streetStep(p.by === -1 ? -1 : 1);
      const at = p.at as { lat?: unknown; lon?: unknown } | undefined;
      return jini.globe.street(typeof at?.lat === 'number' && typeof at.lon === 'number' ? { lat: at.lat, lon: at.lon } : undefined);
    },
    'globe.area': (p) => (p.what === 'off' ? jini.globe.removeArea(typeof p.id === 'string' ? p.id : undefined) : jini.globe.addArea({ name: typeof p.name === 'string' ? p.name : undefined, colour: ['amber', 'red', 'blue'].includes(String(p.colour)) ? (p.colour as 'red') : undefined })),
    'globe.photo': (p) => jini.globe.streetPicture(need(p.id, 'id')),
    'ui.answer': (p, from) => from !== 'phone' && jini.pilot.answer(need(p.id, 'id'), p.answer as Parameters<typeof jini.pilot.answer>[1]),
    'globe.photoTile': (p) => jini.globe.photoTile(Number(p.z), Number(p.x), Number(p.y)),
    'globe.cloudTile': (p) => jini.globe.cloudTile(Number(p.z), Number(p.x), Number(p.y)),
    'globe.tile': (p) => jini.globe.tile(Number(p.z), Number(p.x), Number(p.y)),
    'globe.picture': (p) => jini.globe.picture(need(p.url, 'url')),
    'cards.again': (p) => jini.cards.again(need(p.id, 'id')),
    'link.open': (p) => jini.openLink(need(p.url, 'url'))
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
      const fn = PHONE_METHODS.has(method) ? methods[method] : undefined;
      if (!fn) throw new Error(methods[method] ? `${method} is only available on the PC` : `unknown method ${method}`);
      // A phone can answer this one question. Standing rules are set on the PC.
      if (method === 'permission.respond') params = { ...params, always: false };
      const r = await fn(params, 'phone');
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
  jini.phones = () => pairing?.devices().length ?? 0;

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let authed = tokenOk(url.searchParams.get('token'), token);
    const authTimer = setTimeout(() => {
      if (!authed && !bridgeSockets.has(ws)) ws.close(4401, 'unauthorized');
    }, 5000);
    authTimer.unref?.();
    const join = () => {
      clients.add(ws);
      // A window that reloads mid-question gets the question again instead of leaving the turn waiting.
      for (const { req: request } of pending.values()) send(ws, { event: { type: 'permission.requested', request } });
    };
    if (authed) join();
    ws.on('error', () => ws.terminate());
    ws.on('message', async (raw, binary) => {
      // Sound from the microphone.
      if (binary) {
        if (!authed) return;
        if (ws === mic && jini.talk.on()) return jini.talk.pcm(raw as Buffer);
        if (ws !== waiting) return;
        recent = [...recent.slice(-14), Buffer.from(raw as Buffer)];
        return jini.wake.pcm(raw as Buffer);
      }
      let msg: Rpc;
      try {
        msg = JSON.parse(raw.toString()) as Rpc;
      } catch {
        return send(ws, { error: { code: -32700, message: 'parse error' } });
      }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return send(ws, { error: { code: -32600, message: 'invalid request' } });
      if (msg.params !== undefined && (msg.params === null || typeof msg.params !== 'object')) msg.params = {};
      // SECURITY: the browser extension authenticates with its own bridge token inside browser.hello, never with the control token.
      if (msg.method === 'browser.hello' || (typeof msg.method === 'string' && BRIDGE_METHODS.has(msg.method) && bridgeSockets.has(ws)) || (msg.method === undefined && bridgeSockets.has(ws))) {
        if (msg.method === 'browser.hello') bridgeSockets.add(ws);
        return jini.browser.handleMessage(ws, raw.toString());
      }
      if (!authed) {
        if (msg.method === 'auth' && tokenOk(String(msg.params?.token ?? ''), token)) {
          authed = true;
          send(ws, { id: msg.id, result: { ok: true } });
          return join();
        }
        send(ws, { id: msg.id, error: { code: 401, message: 'unauthorized' } });
        return ws.close(4401, 'unauthorized');
      }
      if (msg.method === 'auth') return send(ws, { id: msg.id, result: { ok: true } });
      const fn = typeof msg.method === 'string' && Object.hasOwn(methods, msg.method) ? methods[msg.method] : undefined;
      if (!fn) return send(ws, { id: msg.id, error: { code: -32601, message: `unknown method ${String(msg.method)}` } });
      try {
        send(ws, { id: msg.id, result: (await fn(msg.params ?? {}, 'pc', ws)) ?? null });
      } catch (e) {
        send(ws, { id: msg.id, error: { code: -32000, message: (e as Error).message } });
      }
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      clients.delete(ws);
      micOff(ws);
      lookAway(ws);
      if (ws === pointing) (pointing = undefined), jini.shopTalk.see();
      waitOff(ws);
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
      pending.forEach((r) => r.answer({ approved: false, reason: 'Jini is closing' }));
      pending.clear();
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((res) => wss.close(() => res()));
    }
  };
}

export { randomUUID };
