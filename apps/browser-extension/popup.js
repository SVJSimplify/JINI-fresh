const $ = (id) => document.getElementById(id);
const LABELS = { connected: 'ONLINE', connecting: 'LINKING', disconnected: 'OFFLINE', 'no-token': 'TOKEN NEEDED', denied: 'TOKEN REJECTED' };
const RING = { connected: 'on', connecting: 'wait', disconnected: '', 'no-token': 'wait', denied: 'bad' };

const ask = (msg) =>
  new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (r) => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else resolve(r ?? { ok: false, error: 'no response' });
    });
  });

const say = (text, err = false) => {
  const m = $('msg');
  m.textContent = text;
  m.className = err ? 'msg err' : 'msg';
};

const render = (s) => {
  const st = s.state ?? 'disconnected';
  $('state').textContent = LABELS[st] ?? st.toUpperCase();
  $('ring').className = `ring ${RING[st] ?? ''}`;
  $('link').textContent = s.url ?? '-';
  $('tabs').textContent = String(s.tabs ?? 0);
  if (s.hasToken && !$('token').value) $('token').placeholder = 'token saved (paste to replace)';
};

const refresh = async () => {
  const r = await ask({ type: 'status' });
  if (r.ok) render(r.status);
  else say(r.error ?? 'status unavailable', true);
};

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const token = $('token').value.trim();
  if (!token) {
    say('paste the token from Jini Settings', true);
    return;
  }
  const r = await ask({ type: 'save-token', token });
  $('token').value = '';
  if (r.ok) {
    say('saved, connecting');
    render(r.status);
  } else say(r.error ?? 'save failed', true);
});

$('clear').addEventListener('click', async () => {
  const r = await ask({ type: 'clear-token' });
  if (r.ok) {
    say('token cleared');
    render(r.status);
  } else say(r.error ?? 'clear failed', true);
});

refresh();
setInterval(refresh, 1500);
