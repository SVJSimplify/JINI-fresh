const DEFAULT_URL = 'ws://127.0.0.1:7777';
const GROUP_TITLE = 'Jini';
const KEEPALIVE_ALARM = 'jini-keepalive';
const PING_MS = 20000;
const MAX_BACKOFF_MS = 30000;
const LOAD_TIMEOUT_MS = 30000;
const TEXT_LIMIT = 20000;
const AX_LIMIT = 150;

let ws = null;
let state = 'disconnected';
let attempt = 0;
let retryTimer = null;
let pingTimer = null;
let ownedCache = null;
let tabCount = 0;

const store = {
  get: (keys) => chrome.storage.local.get(keys),
  set: (v) => chrome.storage.local.set(v),
  remove: (keys) => chrome.storage.local.remove(keys)
};

const session = {
  async get(key, fallback) {
    try {
      const r = await chrome.storage.session.get(key);
      return r[key] ?? fallback;
    } catch {
      return fallback;
    }
  },
  async set(key, value) {
    try {
      await chrome.storage.session.set({ [key]: value });
    } catch {
      return;
    }
  }
};

// The promise is shared, so two callers that arrive while it loads get the same set.
let ownedLoading;
function loadOwned() {
  if (ownedCache) return Promise.resolve(ownedCache);
  ownedLoading ??= session.get('owned', []).then((v) => (ownedCache ??= new Set(v)));
  return ownedLoading;
}

async function saveOwned() {
  await session.set('owned', [...ownedCache]);
}

async function markOwned(tabId) {
  (await loadOwned()).add(tabId);
  await saveOwned();
}

async function unmarkOwned(tabId) {
  const o = await loadOwned();
  if (o.delete(tabId)) await saveOwned();
}

async function requireOwned(tabId) {
  const o = await loadOwned();
  if (!o.has(tabId)) throw new Error('tab is not owned by Jini');
  try {
    await chrome.tabs.get(tabId);
  } catch {
    await unmarkOwned(tabId);
    throw new Error('tab no longer exists');
  }
}

async function ensureGroup(tabId) {
  const groupId = await session.get('groupId', null);
  if (groupId !== null) {
    try {
      await chrome.tabs.group({ tabIds: [tabId], groupId });
      return;
    } catch {
      await session.set('groupId', null);
    }
  }
  const id = await chrome.tabs.group({ tabIds: [tabId] });
  await chrome.tabGroups.update(id, { title: GROUP_TITLE, color: 'cyan', collapsed: true });
  await session.set('groupId', id);
}

function safeUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('invalid url');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http(s) urls are allowed');
  return u.toString();
}

/** `before`: where the tab was. That page is still "complete" for a moment, and is not the one to wait for. */
function waitLoaded(tabId, before) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const onRemoved = (id) => {
      if (id === tabId) finish();
    };
    const timer = setTimeout(finish, LOAD_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.get(tabId).then((t) => {
      if (t.status === 'complete' && t.url && t.url !== 'about:blank' && t.url !== before) finish();
    }, finish);
  });
}

async function describeTab(tabId) {
  const t = await chrome.tabs.get(tabId);
  return { tabId, id: tabId, url: t.url ?? t.pendingUrl ?? '', title: t.title ?? '', owned: true };
}

async function listOwned() {
  const o = await loadOwned();
  const out = [];
  for (const id of [...o]) {
    try {
      const t = await chrome.tabs.get(id);
      out.push({ id, url: t.url ?? t.pendingUrl ?? '', title: t.title ?? '', owned: true });
    } catch {
      o.delete(id);
    }
  }
  await saveOwned();
  tabCount = out.length;
  return out;
}

async function pushTabs() {
  if (!ws || ws.readyState !== WebSocket.OPEN || state !== 'connected') return;
  const tabs = await listOwned();
  sendJson({ method: 'browser.tabs', params: { tabs } });
}

async function withDebugger(tabId, fn) {
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (e) {
    throw new Error(`cannot attach debugger: ${e.message}`);
  }
  try {
    const send = (method, params) => chrome.debugger.sendCommand(target, method, params ?? {});
    return await fn(send);
  } finally {
    try {
      await chrome.debugger.detach(target);
    } catch {
      tabCount = tabCount;
    }
  }
}

async function evaluate(send, fn, arg) {
  const expression = `(${fn.toString()})(${JSON.stringify(arg ?? null)})`;
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? 'page script failed');
  return r.result?.value;
}

function pageRead(limits) {
  const text = (document.body?.innerText ?? '').slice(0, limits.text);
  const links = [];
  for (const a of document.querySelectorAll('a[href]')) {
    if (links.length >= 100) break;
    const t = (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 120);
    if (t) links.push({ text: t, href: a.href });
  }
  return { title: document.title, url: location.href, text, links };
}

function pageLocate(q) {
  const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  let el = null;
  if (q.selector) {
    try {
      el = document.querySelector(q.selector);
    } catch {
      return { error: 'invalid selector' };
    }
  } else if (q.text) {
    const want = norm(q.text);
    const cands = [...document.querySelectorAll('a,button,input[type=button],input[type=submit],[role=button],[role=link],[role=tab],[role=menuitem],summary,label,[onclick]')];
    const label = (e) => norm(e.innerText || e.value || e.getAttribute('aria-label') || e.title);
    el = cands.find((e) => label(e) === want) ?? cands.find((e) => label(e).includes(want)) ?? null;
  }
  if (!el) return { error: 'element not found' };
  // The person was asked about what the click names. "Proceed" must not end on "Proceed to pay".
  if (!q.forType) {
    const risky = /\b(buy|pay|purchase|checkout|check out|place order|confirm order|subscribe|donate|transfer|send money|delete|remove|unsubscribe|confirm|authorize|allow|grant)\b/i;
    const says = norm(el.innerText || el.value || el.getAttribute('aria-label') || el.title).slice(0, 120);
    if (risky.test(says) && !risky.test(`${q.text ?? ''} ${q.selector ?? ''}`)) return { error: `that button says "${says}". Click it by that full text if it is the right one` };
  }
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return { error: 'element not visible' };
  if (q.forType) {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    const hint = `${el.getAttribute('autocomplete') ?? ''} ${el.name ?? ''} ${el.id ?? ''} ${el.getAttribute('aria-label') ?? ''}`;
    if (type === 'password' || /pass(word|wd|code|phrase)?\b|\bpwd\b|\bcvv\b|\bcvc\b|cc-(number|csc|exp)|\botp\b|one-time-code/i.test(hint)) {
      return { error: 'refused: password or secret field' };
    }
    const editable = el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['button', 'submit', 'checkbox', 'radio', 'file', 'image', 'reset'].includes(type));
    if (!editable) return { error: 'element is not editable' };
    if (el.disabled || el.readOnly || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-readonly') === 'true') return { error: 'that field is read-only' };
    el.focus();
    if (typeof el.select === 'function') el.select();
  }
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName.toLowerCase() };
}

function summarizeAx(nodes) {
  const keep = new Set(['link', 'button', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'heading', 'menuitem', 'tab', 'switch', 'option', 'img', 'StaticText']);
  const lines = [];
  for (const n of nodes) {
    if (n.ignored) continue;
    const role = n.role?.value;
    const name = (n.name?.value ?? '').toString().trim();
    if (!role || !keep.has(role) || !name) continue;
    if (role === 'StaticText' && name.length < 3) continue;
    lines.push(`${role}: ${name.slice(0, 100)}`);
    if (lines.length >= AX_LIMIT) break;
  }
  return lines;
}

async function actTabs() {
  return { tabs: await listOwned() };
}

async function actNavigate({ url, tabId, show }) {
  // "Open YouTube" is for the person to see. Pages Jini reads for itself stay in the background.
  const target = safeUrl(url);
  let id = tabId;
  let before;
  if (id === undefined || id === null) {
    const t = await chrome.tabs.create({ url: target, active: show === true });
    id = t.id;
    await markOwned(id);
    try {
      await ensureGroup(id);
    } catch {
      tabCount = tabCount;
    }
  } else {
    await requireOwned(id);
    before = (await chrome.tabs.get(id)).url;
    await chrome.tabs.update(id, show === true ? { url: target, active: true } : { url: target });
  }
  await waitLoaded(id, before);
  const d = await describeTab(id);
  pushTabs();
  return d;
}

async function actRead({ tabId }) {
  await requireOwned(tabId);
  return withDebugger(tabId, async (send) => {
    const page = await evaluate(send, pageRead, { text: TEXT_LIMIT });
    let ax = [];
    try {
      await send('Accessibility.enable');
      const tree = await send('Accessibility.getFullAXTree');
      ax = summarizeAx(tree.nodes ?? []);
    } catch {
      ax = [];
    }
    return { ...page, ax };
  });
}

async function actClick({ tabId, selector, text }) {
  await requireOwned(tabId);
  return withDebugger(tabId, async (send) => {
    const loc = await evaluate(send, pageLocate, { selector, text });
    if (loc.error) throw new Error(loc.error);
    const base = { x: loc.x, y: loc.y, button: 'left', clickCount: 1 };
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: loc.x, y: loc.y });
    await send('Input.dispatchMouseEvent', { ...base, type: 'mousePressed' });
    await send('Input.dispatchMouseEvent', { ...base, type: 'mouseReleased' });
    return { clicked: loc.tag };
  });
}

async function actType({ tabId, selector, text, submit }) {
  await requireOwned(tabId);
  return withDebugger(tabId, async (send) => {
    // SECURITY: the page-side check refuses password, one-time-code and card fields regardless of what the core allowed
    const loc = await evaluate(send, pageLocate, { selector, forType: true });
    if (loc.error) throw new Error(loc.error);
    if (text.length > 0) await send('Input.insertText', { text });
    if (submit) {
      const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' };
      await send('Input.dispatchKeyEvent', { ...key, type: 'keyDown' });
      await send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
    }
    return { typed: text.length, submitted: submit === true };
  });
}

async function actScreenshot({ tabId }) {
  await requireOwned(tabId);
  return withDebugger(tabId, async (send) => {
    const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    return { mime: 'image/png', base64: r.data };
  });
}

async function actClose({ tabId }) {
  await requireOwned(tabId);
  await chrome.tabs.remove(tabId);
  await unmarkOwned(tabId);
  pushTabs();
  return { closed: tabId };
}

const HANDLERS = {
  tabs: actTabs,
  navigate: actNavigate,
  read: actRead,
  click: actClick,
  type: actType,
  screenshot: actScreenshot,
  close: actClose
};

const tails = new Map();

function serial(key, fn) {
  const prev = tails.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => undefined);
  tails.set(key, tail);
  tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}

async function handleAction(params) {
  const h = HANDLERS[params?.action];
  if (!h) throw new Error(`unknown action ${String(params?.action)}`);
  const key = typeof params.tabId === 'number' ? `tab:${params.tabId}` : 'global';
  return serial(key, () => h(params));
}

function sendJson(obj) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(obj));
  } catch {
    return;
  }
}

async function onMessage(raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  if (msg.method === 'browser.welcome') {
    state = 'connected';
    attempt = 0;
    pushTabs();
    return;
  }
  if (msg.method === 'browser.denied') {
    state = 'denied';
    return;
  }
  if (msg.method === 'browser.action' && typeof msg.id === 'string') {
    try {
      const result = await handleAction(msg.params);
      sendJson({ id: msg.id, result });
    } catch (e) {
      sendJson({ id: msg.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
}

function stopPing() {
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = null;
}

function scheduleReconnect() {
  if (retryTimer) return;
  if (state === 'no-token' || state === 'denied') return;
  const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 5)) + Math.floor(Math.random() * 500);
  attempt += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    connect();
  }, delay);
}

async function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  const cfg = await store.get(['bridgeToken', 'url']);
  if (!cfg.bridgeToken) {
    state = 'no-token';
    return;
  }
  state = 'connecting';
  let sock;
  try {
    sock = new WebSocket(cfg.url || DEFAULT_URL);
  } catch {
    state = 'disconnected';
    scheduleReconnect();
    return;
  }
  ws = sock;
  sock.onopen = () => {
    sock.send(JSON.stringify({ method: 'browser.hello', params: { bridgeToken: cfg.bridgeToken } }));
    stopPing();
    pingTimer = setInterval(() => sendJson({ method: 'browser.ping' }), PING_MS);
  };
  sock.onmessage = (ev) => {
    if (typeof ev.data === 'string') onMessage(ev.data);
  };
  sock.onerror = () => undefined;
  sock.onclose = () => {
    if (ws === sock) {
      ws = null;
      stopPing();
      if (state !== 'denied' && state !== 'no-token') state = 'disconnected';
      scheduleReconnect();
    }
  };
}

function disconnect() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  stopPing();
  const s = ws;
  ws = null;
  if (s) {
    try {
      s.close(1000, 'bye');
    } catch {
      state = 'disconnected';
    }
  }
}

async function statusSnapshot() {
  const cfg = await store.get(['bridgeToken', 'url']);
  const o = await loadOwned();
  return { state, url: cfg.url || DEFAULT_URL, hasToken: Boolean(cfg.bridgeToken), tabs: Math.max(o.size, 0) };
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  (async () => {
    if (msg?.type === 'save-token') {
      const token = typeof msg.token === 'string' ? msg.token.trim() : '';
      if (!token || token.length > 512) throw new Error('invalid token');
      await store.set({ bridgeToken: token });
      disconnect();
      attempt = 0;
      state = 'disconnected';
      await connect();
    } else if (msg?.type === 'clear-token') {
      await store.remove(['bridgeToken']);
      disconnect();
      state = 'no-token';
    } else if (msg?.type !== 'status') {
      throw new Error('unknown message');
    }
    return statusSnapshot();
  })().then(
    (status) => respond({ ok: true, status }),
    (e) => respond({ ok: false, error: e instanceof Error ? e.message : String(e) })
  );
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await unmarkOwned(tabId);
  pushTabs();
});

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete' && info.title === undefined) return;
  const o = await loadOwned();
  if (o.has(tabId)) pushTabs();
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === KEEPALIVE_ALARM) connect();
});

function boot() {
  chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  connect();
}

chrome.runtime.onStartup.addListener(boot);
chrome.runtime.onInstalled.addListener(boot);
boot();
