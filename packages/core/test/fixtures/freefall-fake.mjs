#!/usr/bin/env node
// Stand-in for freefall-control.exe: same line protocol, a pretend Spotify, no Windows needed.
import { createInterface } from 'node:readline';
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const names = { 1: ['button', 'Play'], 2: ['field', 'Search'], 3: ['button', 'Delete playlist'], 4: ['button', 'Hang'], 5: ['button', '删除'] };
let held;
createInterface({ input: process.stdin }).on('line', (l) => {
  const { id, op, params: p } = JSON.parse(l);
  const ok = (result) => say({ id, ok: true, result });
  if (op === 'stop') {
    if (held !== undefined && !process.argv.includes('--deaf')) say({ id: held, ok: true, result: { done: [], problem: 'Step 1 did not happen: stopped', changed: false, text: '' } });
    held = undefined;
    return ok({ stopped: true });
  }
  if (op === 'media_watch') return ok({ on: p.on });
  if (op === 'windows') return ok([{ app: 'Spotify', title: 'Liked Songs', front: true, minimized: false }]);
  if (p.app && !/spotify/i.test(p.app)) return say({ id, ok: false, kind: 'problem', error: `${p.app} has no open window. Open now: Spotify` });
  const head = { app: 'Spotify', exe: 'spotify', pid: 77, title: 'Liked Songs' };
  if (op === 'look') return ok({ ...head, count: 2, text: `[1] button "Play"\n[2] field "Search"\nhidden: ${process.argv.filter((a) => a === '--hide-pid').length}` });
  if (op === 'check') return ok({ ...head, steps: p.steps.map((s) => ({ do: s.do, role: names[s.on]?.[0] ?? '', name: names[s.on]?.[1] ?? '', text: s.text ?? '', keys: s.keys ?? '' })) });
  if (p.steps[0].text === 'crash') process.exit(3);
  if (p.steps[0].on === 4) return void (held = id);
  ok({ done: p.steps.map((s) => `${s.do} ${names[s.on]?.[1] ?? ''}`.trim()), problem: '', changed: true, text: `New or changed:\n[1] button "Pause"\nmouse: ${p.mouse}` });
});
process.stdin.on('end', () => process.exit(0));
say({ ready: true });
