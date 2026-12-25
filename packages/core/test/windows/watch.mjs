// Jini's own browser with the Edge that comes with Windows: watched live, taken over, given back.
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OwnBrowser } from '../../dist/own-browser.js';
import { Browsers } from '../../dist/web.js';

const site = http.createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(q.url === '/two' ? '<title>Two</title><p>The second page</p>' : '<title>One</title><input aria-label="Name" autofocus style="position:absolute;left:100px;top:100px;width:300px;height:40px"><p style="margin-top:200px"><a href="/two">Go on</a></p>'));
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const at = `http://127.0.0.1:${site.address().port}/`;
const exe = new Browsers().exe('edge');
if (!exe) throw new Error('there is no Edge here');
const frames = [];
const b = new OwnBrowser({ dataDir: mkdtempSync(join(tmpdir(), 'watch-')), browsers: new Browsers(), broker: { request: async () => ({ approved: true, reason: '' }) }, more: () => false, personal: () => false, test: { exe, args: [], local: true } });
const until = async (what, f) => {
  for (let i = 0; i < 100; i++) {
    if (await f()) return console.log(`PASS ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`FAILED: ${what}`);
};
const use = (name, args) => b.tools().find((t) => t.name === name).run(args, { signal: new AbortController().signal, actor: 'jini', origin: 'user', sessionId: 's' });
try {
  b.watch('s', (f) => frames.push(f), 40);
  await use('web_open', { url: at });
  await until('the page comes as pictures', () => frames.length > 0 && frames[0].width === 1280);
  b.hold('s', true);
  for (const type of ['down', 'up']) await b.hand('s', { do: 'mouse', type, x: 200, y: 120, button: 'left', clicks: 1 });
  for (const c of 'abc') for (const type of ['down', 'up']) await b.hand('s', { do: 'key', type, key: c, code: `Key${c.toUpperCase()}`, vk: c.toUpperCase().charCodeAt(0), text: c });
  b.hold('s', false);
  const r = await use('web_open', {});
  await until('what the user typed is on the page', () => JSON.stringify(r).includes('abc'));
  const n = frames.length;
  await use('web_use', { steps: [{ do: 'click', on: 'Go on' }] });
  await until('the pictures go on after a new page', () => frames.length > n);
  await until('the name of the page is known', () => b.page('s')?.title === 'Two');
} finally {
  b.close();
  site.close();
}
setTimeout(() => process.exit(0), 3500);
