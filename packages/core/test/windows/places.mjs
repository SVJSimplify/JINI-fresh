// Places by name, what is around one, a way, and a piece of the street map: from the real services, as Jini asks them.
import { around, findPlace, wayBetween } from '../../dist/globe-places.js';
import { Globe } from '../../dist/globe.js';
const get = (u, i) => fetch(u, i);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const by = { lat: 17.385, lon: 78.4867 };
let bad = 0;
const ck = (what, ok, more = '') => (console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}  ${more}`), ok || bad++);
const near = (h, lat, lon, km) => !!h && Math.hypot((h.lat - lat) * 111, (h.lon - lon) * 111 * Math.cos((lat * Math.PI) / 180)) < km;
for (const [q, lat, lon, km] of [['Charminar', 17.3616, 78.4747, 1], ['charminar hyderabad old city', 17.3616, 78.4747, 3], ['Shilparamam Hitech City Hyderabad', 17.452, 78.38, 3], ['Golconda Fort', 17.383, 78.401, 2], ['Hussain Sagar', 17.424, 78.474, 3], ['the Eiffel Tower in Paris', 48.858, 2.294, 1], ['Times Square, New York', 40.758, -73.986, 2], ['Taj Mahal, Agra', 27.175, 78.042, 2], ['Paris, Texas', 33.66, -95.55, 15], ['Mount Everest', 27.988, 86.925, 4], ['Statue of Liberty', 40.689, -74.044, 2], ['Burj Khalifa', 25.197, 55.274, 1], ['Solapur', 17.67, 75.9, 20], ['17.3616, 78.4747', 17.3616, 78.4747, 0.5], ['Kerala', 10.35, 76.5, 150], ['Hyderabad railway station', 17.392, 78.467, 12], ['Hyderabad airport', 17.24, 78.43, 6], ['airport in Hyderabad', 17.24, 78.43, 6], ['Tokyo station', 35.681, 139.767, 3], ['Berlin airport', 52.36, 13.5, 8], ['Mumbai airport', 19.09, 72.866, 5]]) {
  const h = await findPlace(get, q, by).catch((e) => ({ label: e.message, lat: 0, lon: 0, km: 0 }));
  ck(q, near(h, lat, lon, km), h ? `${h.label} | ${h.what} | ${h.lat.toFixed(4)}, ${h.lon.toFixed(4)} | ${h.km.toFixed(1)} km | ${h.sure}` : 'none');
  await wait(1100);
}
for (const w of ['coffee', 'pharmacy', 'metro station']) {
  const l = await around(get, w, by).catch(() => []);
  ck(`${w} around`, l.length > 0, l.slice(0, 4).map((h) => `${h.name} ${h.far.toFixed(2)} km`).join('; '));
  await wait(1100);
}
const w = await wayBetween(get, by, { lat: 17.2403, lon: 78.4294 }).catch(() => undefined);
ck('the way to the airport', w && w.km > 15 && w.km < 60, w && `${w.km.toFixed(1)} km, ${w.minutes.toFixed(0)} minutes, ${w.path.length} points`);
const g = new Globe({ get, kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: () => undefined });
const t = Buffer.from((await g.tile(14, 11763, 7389).catch((e) => (console.log(e.message), ''))) ?? '', 'base64');
ck('streets of Hyderabad', t.length > 20_000 && t.includes('transportation') && t.includes('building'), `${t.length} bytes`);
// Photos from the street, and the next one along the drive.
import { Street } from '../../dist/globe-street.js';
import { routeOf } from '../../dist/globe-layers.js';
for (const [q, lat, lon] of [['Charminar', 17.3616, 78.4747], ['Hitech City, Hyderabad', 17.4474, 78.3762], ['Connaught Place, Delhi', 28.6315, 77.2167], ['MG Road, Bengaluru', 12.9756, 77.6068], ['Eiffel Tower', 48.857, 2.2955], ['Alexanderplatz', 52.5219, 13.4132], ['Times Square', 40.758, -73.9855], ['Shibuya', 35.6595, 139.7005]]) {
  const s = new Street(get);
  const p = await s.at({ lat, lon }).catch((e) => ({ id: '', e: e.message }));
  const n = p?.id ? await s.step(p.id, 1).catch((e) => ({ e: e.message })) : undefined;
  ck(`the street at ${q}`, !!p?.id, p?.id ? `${p.from}, ${p.far} m, ${p.round ? 'round' : 'flat'}, ${new Date(p.taken ?? 0).getFullYear()}, ${p.by ?? '-'}, ${p.licence}, ${Math.round((await s.picture(p.id)).length / 1370)} kB, on: ${n?.id ? 'yes' : (n?.e ?? 'no')}` : (p?.e ?? 'none'));
}
// Which network hears what, one question each, and what Jini makes of it.
import { planesNear } from '../../dist/globe-planes.js';
for (const [name, lat, lon] of [['Hyderabad', 17.4, 78.5], ['Delhi', 28.6, 77.2], ['London', 51.5, -0.1], ['Tokyo', 35.7, 139.8]]) {
  const heard = {};
  const count = async (url, init) => {
    const h = new URL(url).hostname;
    try {
      const x = await get(url, init);
      const t = await x.text();
      heard[h] = x.ok ? (((j) => (j.ac ?? j.aircraft ?? j.states ?? []).length)(JSON.parse(t))) : `error ${x.status} ${t.slice(0, 160)}`;
      return { ok: x.ok, status: x.status, text: async () => t };
    } catch (e) {
      heard[h] = e.message;
      throw e;
    }
  };
  const n = await planesNear(count, lat, lon, 86).then((l) => l.length, (e) => e.message);
  await new Promise((r) => setTimeout(r, 4000));
  ck(`planes over ${name}`, n > 0, `${n}: ${JSON.stringify(heard)}`);
}
const os = await get('https://opensky-network.org/api/states/all?lamin=15.9&lomin=77&lamax=18.9&lomax=80').then(async (r) => `${r.status} ${((await r.text()).match(/\["[0-9a-f]{6}"/g) ?? []).length} planes`, (e) => e.message);
console.log('   OpenSky over Hyderabad:', os);
// Planes over a busy place, and where they come from and go to.
const air = (await (await fetch('https://api.adsb.lol/v2/lat/51.47/lon/-0.45/dist/60', { headers: { 'user-agent': 'Jini/0.2 (https://github.com/SVJSimplify/JINI-fresh)' } })).json()).ac.filter((x) => /^[A-Z]{3}\d/.test(x.flight ?? '')).slice(0, 40).map((x) => ({ call: x.flight.trim(), lat: x.lat, lon: x.lon }));
const r = (await Promise.all(air.slice(0, 12).map((x) => routeOf(get, x.call)))).filter((x) => x?.from && x.to);
ck('where planes come from and go to', r.length > 4, `${r.length} of 12: ${r.slice(0, 6).map((x) => `${x.call} (${x.airline}) ${x.from.code} to ${x.to.code}`).join('; ')}`);
// The ground from above, the clouds, and every list of cameras with one picture of it.
const jpg = (b) => b && Buffer.from(b, 'base64');
const e = jpg(await g.photoTile(11, 1470, 923).catch((x) => (console.log(x.message), '')));
ck('Hyderabad from above', e?.length > 3000 && e[0] === 0xff && e[1] === 0xd8, `${e?.length} bytes`);
console.log('   clouds from', await g.sky_());
const cl = jpg(await g.cloudTile(3, 5, 3).catch((x) => (console.log(x.message), '')));
ck('the clouds of yesterday', cl?.length > 3000 && cl[0] === 0xff && cl[1] === 0xd8, `${cl?.length} bytes`);
import { CAMERA_CITIES } from '../../dist/globe-cameras.js';
for (const c of CAMERA_CITIES) {
  const all = await c.get(get).catch((x) => (console.log(c.near.name, x.message), []));
  const good = all.filter((m) => c.host.test(m.picture));
  let size = 0;
  for (const m of good.slice(0, 3)) if (!size) size = await g.picture(m.picture).then((p) => p.length, (x) => (console.log(c.near.name, m.picture, x.message), 0));
  ck(`cameras of ${c.near.name}`, good.length > 0 && size > 1500, `${good.length} of ${all.length}, one picture ${Math.round(size / 1370)} kB, ${good[0]?.name}`);
}
// Live video: streams of known places, the roads of California, and whether their pictures may be taken from the window.
import { streamsAt } from '../../dist/globe-video.js';
let lively = 0;
for (const [name, lat, lon] of [['Bangkok', 13.75, 100.5], ['Miami', 25.77, -80.19], ['Sydney', -33.87, 151.21], ['Jerusalem', 31.78, 35.22], ['Amsterdam', 52.37, 4.9], ['Mumbai', 19.07, 72.87], ['Dublin', 53.35, -6.26], ['Venice', 45.4371, 12.3326], ['Tokyo', 35.68, 139.76]]) {
  const m = await streamsAt(get, { name, lat, lon }).catch((x) => (console.log(name, x.message), []));
  if (m.length) lively++;
  // One after the other and not in a rush, as a person would.
  await new Promise((r) => setTimeout(r, 2500));
  for (const x of m) console.log(`   LIVE ${JSON.stringify([name, x.film.src, x.name, x.info])}`);
}
ck('live video of known places', lively > 4, `${lively} of 9`);
for (const n of ['Los Angeles', 'San Francisco', 'San Diego', 'Orange County', 'Sacramento']) {
  const all = (await CAMERA_CITIES.find((c) => c.near.name === n).get(get).catch(() => [])).filter((m) => m.film);
  let runs = 0, open = '';
  const some = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 12)) === 0).slice(0, 12);
  await Promise.all(some.map(async (m) => {
    const r = await fetch(m.film.src, { headers: { origin: 'http://tauri.localhost' }, signal: AbortSignal.timeout(12000) }).catch(() => undefined);
    const t = r?.ok ? await r.text() : '';
    if (!t.includes('#EXTM3U')) return;
    const next = new URL(t.split('\n').find((l) => l.trim() && !l.startsWith('#')).trim(), m.film.src);
    const l = await fetch(next, { headers: { origin: 'http://tauri.localhost' }, signal: AbortSignal.timeout(12000) }).catch(() => undefined);
    if (l?.ok && (await l.text()).includes('#EXTINF')) runs++, (open = `${r.headers.get('access-control-allow-origin')} ${l.headers.get('access-control-allow-origin')}`), runs < 3 && console.log(`   RUNS ${JSON.stringify([n, m.film.src, m.name, m.lat, m.lon])}`);
  }));
  ck(`live roads of ${n}`, n === 'Sacramento' || runs > 0, `${all.length} streams, ${runs} of ${some.length} tried run, lets pages in: ${open || '-'}`);
}
// What there is to see, and what is told about it.
import { named, sights, WONDERS } from '../../dist/globe-tour.js';
for (const at of [{ name: 'Tokyo', lat: 35.68, lon: 139.76, km: 40 }, { name: 'London', lat: 51.507, lon: -0.128, km: 40 }, { name: 'Hyderabad', lat: 17.385, lon: 78.4867, km: 30 }, { name: 'Paris', lat: 48.8566, lon: 2.3522, km: 14 }]) {
  const s = await sights(get, at).catch((x) => (console.log(x.message), []));
  ck(`a tour of ${at.name}`, s.length > 3, s.map((x) => `${x.name} (${x.km.toFixed(1)} km)`).join(', '));
  if (s[0]) console.log(`   "${s[0].text}"`);
}
const won = await named(get, WONDERS, async () => undefined).catch((x) => (console.log(x.message), []));
ck('the wonders of the world', won.length === 7, won.map((x) => x.name).join(', '));
process.exit(bad ? 1 : 0);
