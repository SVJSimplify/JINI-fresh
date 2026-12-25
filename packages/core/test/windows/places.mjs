// Places by name, what is around one, a way, and a piece of the street map: from the real services, as Jini asks them.
import { around, findPlace, wayBetween } from '../../dist/globe-places.js';
import { Globe } from '../../dist/globe.js';
const get = (u, i) => fetch(u, i);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const by = { lat: 17.385, lon: 78.4867 };
let bad = 0;
const ck = (what, ok, more = '') => (console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}  ${more}`), ok || bad++);
const near = (h, lat, lon, km) => !!h && Math.hypot((h.lat - lat) * 111, (h.lon - lon) * 111 * Math.cos((lat * Math.PI) / 180)) < km;
for (const [q, lat, lon, km] of [['Charminar', 17.3616, 78.4747, 1], ['charminar hyderabad old city', 17.3616, 78.4747, 3], ['eifel tower paris', 48.858, 2.294, 1], ['Hyderabad railway station', 17.392, 78.467, 6], ['Shilparamam Hitech City Hyderabad', 17.452, 78.38, 3], ['Golconda Fort', 17.383, 78.401, 2], ['Hussain Sagar', 17.424, 78.474, 3], ['the Eiffel Tower in Paris', 48.858, 2.294, 1], ['Times Square, New York', 40.758, -73.986, 2], ['Taj Mahal, Agra', 27.175, 78.042, 2], ['Paris, Texas', 33.66, -95.55, 15], ['Mount Everest', 27.988, 86.925, 4], ['Statue of Liberty', 40.689, -74.044, 2], ['Burj Khalifa', 25.197, 55.274, 1], ['Solapur', 17.67, 75.9, 20], ['17.3616, 78.4747', 17.3616, 78.4747, 0.5], ['Kerala', 10.35, 76.5, 150]]) {
  const h = await findPlace(get, q, by).catch((e) => ({ label: e.message, lat: 0, lon: 0, km: 0 }));
  ck(q, near(h, lat, lon, km), h ? `${h.label} | ${h.what} | ${h.lat.toFixed(4)}, ${h.lon.toFixed(4)} | ${h.km.toFixed(1)} km | ${h.sure}` : 'none');
  await wait(1100);
}
for (const w of ['coffee', 'pharmacy', 'metro station']) {
  const l = await around(get, w, by).catch(() => []);
  ck(`${w} around`, l.length > 0, l.slice(0, 4).map((h) => `${h.name} ${h.far.toFixed(2)} km`).join('; '));
  await wait(1100);
}
// Are those really the nearest ones? Another service that reads the same map knows.
try {
  const r = await (await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'user-agent': 'Jini test (github.com/SVJSimplify/JINI-fresh)' }, body: 'data=' + encodeURIComponent(`[out:json];nwr(around:3000,${by.lat},${by.lon})[amenity=pharmacy][name];out center;`) })).json();
  const d = r.elements.map((e) => { const p = e.center ?? e; return [Math.hypot((p.lat - by.lat) * 111.2, (p.lon - by.lon) * 111.2 * Math.cos((by.lat * Math.PI) / 180)), e.tags.name]; }).sort((a, b) => a[0] - b[0]);
  console.log('pharmacies after Overpass:', d.length, d.slice(0, 5).map(([k, n]) => `${n} ${k.toFixed(2)} km`).join('; '));
} catch (e) { console.log('Overpass:', e.message); }
const w = await wayBetween(get, by, { lat: 17.2403, lon: 78.4294 }).catch(() => undefined);
ck('the way to the airport', w && w.km > 15 && w.km < 60, w && `${w.km.toFixed(1)} km, ${w.minutes.toFixed(0)} minutes, ${w.path.length} points`);
const g = new Globe({ get, kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: () => undefined });
const t = Buffer.from((await g.tile(14, 11763, 7389).catch((e) => (console.log(e.message), ''))) ?? '', 'base64');
ck('streets of Hyderabad', t.length > 20_000 && t.includes('transportation') && t.includes('building'), `${t.length} bytes`);
process.exit(bad ? 1 : 0);
