// Runs with the node and the core that the installer put on this PC, not with what lies in the repository: opens a
// terminal the way the window does, types in it, and reads the answer. Loads the voice engine too.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const res = process.argv[2];
const data = mkdtempSync(join(tmpdir(), 'jini-installed-'));
const core = spawn(join(res, process.platform === 'win32' ? 'node.exe' : 'node'), [join(res, 'jini-core.mjs')], { cwd: data, env: { ...process.env, JINI_DATA_DIR: data, JINI_PORT: '7798', JINI_PAIR_PORT: '7797' }, stdio: ['ignore', 'pipe', 'inherit'] });
const stop = (code) => (core.kill(), process.exit(code));
setTimeout(() => (console.error('it took too long'), stop(1)), 240000).unref();
let out = '';
const token = await new Promise((ok) => core.stdout.on('data', (d) => ((out += d), /JINI_TOKEN=(\S+)/.exec(out) && ok(/JINI_TOKEN=(\S+)/.exec(out)[1]))));

try {
  const ws = new WebSocket('ws://127.0.0.1:7798');
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  const waits = new Map();
  let seen = '';
  ws.onmessage = ({ data: d }) => {
    const m = JSON.parse(d);
    if (m.event?.type === 'shell.data') seen += m.event.data;
    waits.get(m.id)?.(m);
  };
  let n = 0;
  const call = (method, params = {}) =>
    new Promise((ok, no) => {
      const id = `i${n++}`;
      waits.set(id, (m) => (m.error ? no(new Error(typeof m.error === 'string' ? m.error : (m.error.message ?? JSON.stringify(m.error)))) : ok(m.result)));
      ws.send(JSON.stringify({ id, method, params, token }));
    });
  await call('auth', { token });
  const s = await call('shells.open', { folder: data, cols: 100, rows: 30 });
  await new Promise((r) => setTimeout(r, 3000));
  await call('shells.write', { id: s.id, data: process.platform === 'win32' ? 'echo ("jini-" + (40+2))\r' : 'echo jini-$((40+2))\r' });
  for (let i = 0; i < 100 && !/jini-42/.test(seen); i++) await new Promise((r) => setTimeout(r, 200));
  assert.match(seen, /jini-42/, `the terminal said: ${seen.slice(-600)}`);
  await call('shells.close', { id: s.id });
  console.log('the terminal works in the installed Jini');
  if (process.platform === 'win32') {
    assert.ok(createRequire(join(res, 'jini-core.mjs'))('sherpa-onnx-node').KeywordSpotter);
    const { Vad } = createRequire(join(res, 'jini-core.mjs'))('sherpa-onnx-node');
    const vad = new Vad({ sileroVad: { model: join(res, 'silero_vad.onnx'), threshold: 0.4, windowSize: 512 }, sampleRate: 16000, numThreads: 1, provider: 'cpu' }, 10);
    vad.acceptWaveform(new Float32Array(512));
    assert.equal(vad.isDetected(), false);
    console.log('the voice engine loads, and tells speech from silence');
  }
  // The check that people run on their own PC, here on this one. Voice, model and agents are not set up on it.
  await call('check.start', { kind: 'quick' });
  let state;
  do {
    await new Promise((r) => setTimeout(r, 1000));
    state = await call('check.state');
  } while (state.running);
  console.log((await call('check.report', { version: 'installed' })).text);
  if (process.platform === 'win32') for (const id of ['memory', 'terminal', 'files', 'schedule', 'apps', 'browser']) assert.equal(state.items.find((x) => x.id === id).state, 'ok', `${id}: ${state.items.find((x) => x.id === id).say}`);
  stop(0);
} catch (e) {
  console.error(e);
  stop(1);
}
