// What cannot be tried on Linux: a shared terminal, the clipboard, the volume, and a picture of the screen.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DesktopController } from '../../dist/desktop.js';
import { pcTools, runPs } from '../../dist/pc.js';
import { Shells } from '../../dist/shells.js';

const yes = { request: async () => ({ approved: true, risk: 'controlled', reason: '' }), audit: () => undefined };
const ctx = { signal: new AbortController().signal, actor: 'jini', origin: 'user' };
const dir = mkdtempSync(join(tmpdir(), 'jini-hands-'));

const shells = new Shells({ env: process.env, broker: yes, trusted: () => false });
const term = shells.tool();
let r = await term.run({ do: 'open', folder: dir, text: "'two words'.Length + 33" }, ctx);
console.log(r.say ?? r.reason);
assert.equal(r.status, 'ok');
assert.match(r.say, /\b42\b/);
r = await term.run({ do: 'type', text: '$name = Read-Host "Who"' }, ctx);
r = await term.run({ do: 'type', text: 'Vikhyath' }, ctx);
r = await term.run({ do: 'type', text: '"hello $name"' }, ctx);
console.log(r.say ?? r.reason);
assert.match(r.say, /hello Vikhyath/);
shells.closeAll();

const tool = (n) => pcTools({ broker: yes }).find((t) => t.name === n);
r = await tool('clipboard').run({ do: 'copy', text: 'Grüße, नमस्ते, తెలుగు\nsecond line' }, ctx);
assert.equal(r.status, 'ok');
r = await tool('clipboard').run({ do: 'read' }, ctx);
assert.equal(String(r.data).replace(/\r/g, '').trim(), 'Grüße, नमस्ते, తెలుగు\nsecond line');
console.log('clipboard works');
r = await tool('pc_control').run({ do: 'status' }, ctx);
console.log(r.say ?? r.reason);
assert.equal(r.status, 'ok');
assert.match(r.say, /Drive C: \d+ GB free/);
r = await tool('pc_control').run({ do: 'volume', value: 30 }, ctx);
console.log(r.say ?? r.reason);
// A build machine may have no speaker. Anything else would be a mistake in how Windows is asked.
assert.ok(r.status === 'ok' ? /30%/.test(r.say) : /no speaker/.test(r.reason), r.reason);
r = await tool('pc_control').run({ do: 'play_pause' }, ctx);
assert.equal(r.status, 'ok');
assert.equal((await runPs('Write-Output "ok"')).trim(), 'ok');

const d = new DesktopController(yes, { timeoutMs: 60000 });
const shot = await d.run({ cmd: 'screenshot', max: 800 }, 'jini');
assert.ok(shot.ok, JSON.stringify(shot.error));
const jpg = Buffer.from(shot.result.base64, 'base64');
assert.equal(jpg.readUInt16BE(0), 0xffd8);
assert.ok(shot.result.width <= 800 && jpg.length > 1000);
console.log('screen', shot.result.width, shot.result.height, jpg.length);
process.exit(0);
