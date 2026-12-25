// A page with a song in the real Edge: Windows tells the helper, the helper tells Jini, and Jini can pause it.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import { crc32, deflateSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FreefallBridge } from '../../dist/freefall.js';
const rate = 8000, sec = 120, n = rate * sec * 2, wav = Buffer.alloc(44 + n);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n, 40);
for (let i = 0; i < n / 2; i++) wav.writeInt16LE(Math.round(3000 * Math.sin(i / 6)), 44 + i * 2);
// Browsers pass on no picture that is smaller than a thumbnail, so this is one of 300 by 300.
const part = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', Buffer.from([0, 0, 1, 44, 0, 0, 1, 44, 8, 2, 0, 0, 0])), part('IDAT', deflateSync(Buffer.alloc(300 * 901, 90).map((v, i) => (i % 901 ? v : 0)))), part('IEND', Buffer.alloc(0))]);
const page = `<title>Test Song</title><audio id=a src=/a.wav autoplay></audio><script>const s=['Test Song','Second Song'];let n=0;const set=()=>{navigator.mediaSession.metadata=new MediaMetadata({title:s[n],artist:'Test Band',artwork:[{src:'/p.png',sizes:'300x300',type:'image/png'}]})};set();for(const k of ['nexttrack','previoustrack'])navigator.mediaSession.setActionHandler(k,()=>{n=1-n;a.currentTime=0;set()});navigator.mediaSession.setActionHandler('seekto',e=>{a.currentTime=e.seekTime})</script>`;
http.createServer((q, r) => { const [b, t] = q.url === '/a.wav' ? [wav, 'audio/wav'] : q.url === '/p.png' ? [png, 'image/png'] : [Buffer.from(page), 'text/html']; const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? ''); const [f, l] = m ? [+m[1], m[2] ? +m[2] : b.length - 1] : [0, b.length - 1]; r.writeHead(m ? 206 : 200, { 'content-type': t, 'content-length': l - f + 1, 'accept-ranges': 'bytes', ...(m ? { 'content-range': `bytes ${f}-${l}/${b.length}` } : {}) }); r.end(b.subarray(f, l + 1)); }).listen(8099, '127.0.0.1');
let now = []; const heard = [];
const ff = new FreefallBridge({ onEvent: (e) => { now = e.playing ?? []; heard.push(now.map((p) => `${p.title} by ${p.artist} ${p.state} ${p.at}/${p.long} next ${p.next} seek ${p.seek} art ${(p.art ?? '').length} [${p.app}]`).join(' + ') || 'nothing'); } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (f()) return true; return false; };
let bad = 0; const ck = (what, ok) => (console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`), ok || bad++);
console.log((await ff.start()).state); await ff.call('media_watch', { on: true }); await wait(1500);
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => existsSync(p));
spawn(edge, ['--autoplay-policy=no-user-gesture-required', '--no-first-run', `--user-data-dir=${join(process.env.RUNNER_TEMP ?? '.', 'edge-song')}`, 'http://127.0.0.1:8099/'], { stdio: 'ignore' });
const at = () => now.find((p) => /Song/.test(p.title));
ck('hears that a song plays', await until(() => at()?.state === 'playing', 25000));
ck('with its artist, length and picture', (await until(() => at()?.artist === 'Test Band' && at()?.long > 100 && at()?.art?.startsWith('data:image/'), 8000)));
const act = async (what, more = {}) => (await ff.call('media_do', { what, app: at()?.app ?? '', ...more })).did;
ck('pauses it', (await act('toggle')) && (await until(() => at()?.state === 'paused', 6000)));
ck('plays on', (await act('play')) && (await until(() => at()?.state === 'playing', 6000)));
ck('goes to the next one', (await act('next')) && (await until(() => at()?.title === 'Second Song', 6000)));
ck('jumps in it', (await act('seek', { to: 60 }).then((d) => (console.log('seek did', d), d))) && (await until(() => at()?.at > 55, 6000)));
try { execFileSync('taskkill', ['/IM', 'msedge.exe', '/F'], { stdio: 'ignore' }); } catch { /* gone already */ }
ck('and hears that it is over', await until(() => !at(), 10000));
console.log(heard.join('\n')); ff.stop(); process.exit(bad ? 1 : 0);
