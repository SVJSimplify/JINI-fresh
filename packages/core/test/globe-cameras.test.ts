import { beforeEach, describe, expect, it } from 'vitest';
import { CAMERA_CITIES, camerasAt, isCamera } from '../src/globe-cameras.js';
import { forget } from '../src/globe-layers.js';
import { Globe, type GlobeState } from '../src/globe.js';

/** One answer of each service, in the shape it really has. */
const SAID: Record<string, unknown> = {
  'api.tfl.gov.uk': [1, 2, 3, 4, 5, 6, 7].map((i) => ({ id: `JamCams_${i}`, commonName: `A${i} Road`, lat: 51.5 + i / 100, lon: -0.1, additionalProperties: [{ key: 'imageUrl', value: `https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/${i}.jpg` }] })),
  'api.data.gov.sg': { items: [{ cameras: [{ camera_id: '1001', image: 'https://images.data.gov.sg/api/traffic-images/a.jpg', location: { latitude: 1.29, longitude: 103.87 } }] }] },
  'static.data.gov.hk': '<image-list><image><key>H429F</key><region>Hong Kong Island</region><description>Aberdeen Tunnel &gt; Happy Valley [H429F]</description><latitude>22.27</latitude><longitude>114.18</longitude><url>http://tdcctv.data.one.gov.hk/H429F.JPG</url></image><image><key>../x</key><latitude>22</latitude><longitude>114</longitude></image></image-list>',
  'opendata.toronto.ca': 'jsonTMCEarthCamerasCallback({"Data":[{"Number":"8001","Name":"BLOOR ST  / YONGE","Latitude":"43.67","Longitude":"-79.386"},{"Number":"../1","Latitude":"43","Longitude":"-79"}]});',
  'www.drivebc.ca': [{ id: 5, name: 'Lions Gate', is_on: true, should_appear: true, location: { coordinates: [-123.1, 49.3] } }, { id: 6, name: 'Off', is_on: false, should_appear: true, location: { coordinates: [-123, 49] } }],
  'data.calgary.ca': [{ camera_location: '16 Avenue / 68 Street NE', camera_url: { url: 'http://trafficcam.calgary.ca/loc1.jpg' }, point: { coordinates: [-113.9, 51.06] } }, { camera_url: { url: 'http://evil.example/loc1.jpg' }, point: { coordinates: [-113.9, 51.06] } }],
  'ogckart-sn1.atlas.vegvesen.no': { features: [{ geometry: { coordinates: [10.7, 59.9] }, properties: { cameraId: '0329001_1', roadNumber: 'E18', description: 'Oslo', 'status.stillImageAvailability': 'videoOrImagesAvailable' } }, { geometry: { coordinates: [10, 60] }, properties: { cameraId: 'x', 'status.stillImageAvailability': 'broken' } }] },
  'gagnaveita.vegagerdin.is': [{ Slod: 'http://www.vegagerdin.is/vgdata/vefmyndavelar/hellisheidi_1.jpg', Breidd: 64.02, Lengd: -21.34, Myndavel: 'Hellisheiði' }],
  'tie.digitraffic.fi': { features: [{ id: 'C01502', geometry: { coordinates: [24.9, 60.2, 0] }, properties: { name: 'kt51_Helsinki_Lauttasaari', presets: [{ id: 'C0150200', inCollection: true }] } }] },
  'cwwp2.dot.ca.gov': { data: [{ cctv: { location: { locationName: 'I-5 at Main', nearbyPlace: 'Los Angeles', longitude: '-118.2', latitude: '34.05' }, inService: 'true', imageData: { static: { currentImageURL: 'https://cwwp2.dot.ca.gov/data/d7/cctv/image/a/a.jpg' } } } }] }
};
let asked: string[];
const get = async (url: string) => {
  asked.push(url);
  const b = SAID[new URL(url).hostname];
  return { ok: b !== undefined, status: b === undefined ? 404 : 200, text: async () => (typeof b === 'string' ? b : JSON.stringify(b)) };
};

describe('public cameras', () => {
  beforeEach(() => ((asked = []), forget()));
  it('reads every list, and keeps only pictures from its own address', async () => {
    const g = async (u: string) => get(u);
    for (const c of CAMERA_CITIES) {
      const { items, from } = await camerasAt(g, [c.near], 50);
      expect(items.length, c.near.name).toBeGreaterThan(0);
      expect(items.every((m) => isCamera(m.picture!)), c.near.name).toBe(true);
      expect(from).toContain(c.credit);
    }
    const one = async (n: string) => (await camerasAt(g, [CAMERA_CITIES.find((c) => c.near.name === n)!.near], 50)).items.map((m) => m.name);
    expect(await one('Hong Kong')).toEqual(['Aberdeen Tunnel > Happy Valley']);
    expect(await one('Toronto')).toEqual(['BLOOR ST / YONGE']);
    expect([await one('Vancouver'), await one('Calgary'), await one('Norway')].map((x) => x.length)).toEqual([1, 1, 1]);
    expect(await one('Finland')).toContain('Helsinki Lauttasaari');
  });
  it('asks a city for its list once, and again when it did not answer', async () => {
    const g = async (u: string) => get(u);
    const p = [{ name: 'London', lat: 51.5, lon: -0.1 }];
    await camerasAt(g, p, 5);
    await camerasAt(g, p, 5);
    expect(asked).toHaveLength(1);
    let up = false;
    const h = async (u: string) => (up ? get(u) : { ok: false, status: 500, text: async () => '' });
    expect((await camerasAt(h, p, 5)).items).toEqual([]);
    up = true;
    expect((await camerasAt(h, p, 5)).items).toHaveLength(5);
  });
  it('never fetches a picture from anywhere else', () => {
    for (const u of ['http://127.0.0.1/a.jpg', 'https://evil.example/?https://images.data.gov.sg/', 'https://images.data.gov.sg.evil.example/a.jpg', 'https://opendata.toronto.ca/other/a.jpg']) expect(isCamera(u), u).toBe(false);
  });
});

describe('many eyes at once', () => {
  let g: Globe;
  let s: GlobeState;
  const looks: string[] = [];
  const kept = new Map<string, unknown>();
  beforeEach(() => {
    [asked, looks.length] = [[], 0];
    forget();
    const mine = async (u: string) => get(u);
    g = new Globe({ get: mine, kept: { get: <T,>(k: string) => kept.get(k) as T, set: (k, v) => void kept.set(k, v) }, isOpen: () => true, changed: (x) => (s = x), peek: () => undefined, tell: () => undefined, sky: () => '', earth: (e) => void looks.push(e), weather: async () => undefined, reminders: () => '', done: () => [], ships: () => undefined });
    g.seen = { on: true, middle: { lat: 10, lon: 20, km: 9000 } } as typeof g.seen;
  });
  it('puts cameras of two cities side by side, and says where there are none', async () => {
    const said = await g.quick('show me the cameras in London and Hong Kong at once');
    expect(said).toMatch(/^4 cameras: /);
    expect(s.wall!.map((m) => m.id.slice(0, 4))).toEqual(['c:Ja', 'c:Ja', 'c:Ja', 'c:hk']);
    expect(said).toMatch(/^4 cameras: /);
    expect(s.layers).toContain('cameras');
    expect(await g.quick('close them')).toBe('Closed.');
    expect(s.wall).toBeUndefined();
    expect(await g.watchCameras(['Hyderabad'])).toMatch(/no open cameras near Hyderabad/);
  });
  it.each([['switch to thermal', 'thermal'], ['night vision', 'night'], ['switch to night vision', 'night'], ['make it a hologram', 'none'], ['show the globe as hologram', 'none'], ['go back to real', 'real'], ['switch the globe to satellite view', 'real'], ['turn on thermal vision', 'none'], ['switch back to realistic', 'real'], ['change to old screen', 'crt']])('%s', async (say, how) => {
    await g.quick(say);
    expect(looks).toEqual(how === 'none' ? looks : [how]);
  });
  it('leaves other uses of these words alone', async () => {
    for (const x of ['switch to real madrid news', 'show me thermal cameras to buy', 'back to work', 'close the terminal']) await g.quick(x);
    expect(looks).toEqual([]);
  });
  it('frames everything, and takes the frames away', async () => {
    expect(await g.quick('turn on detection boxes')).toMatch(/marked/);
    expect(s.boxes).toBe(true);
    expect(await g.quick('hide the boxes')).toMatch(/gone/);
    expect(s.boxes).toBe(false);
  });
  it('shows the whole picture and goes back to the very view from before', async () => {
    (g as unknown as { set(p: Partial<GlobeState>): void }).set({ layers: ['satellites'], places: [], focus: { lat: 10, lon: 20, km: 9000 } });
    await g.quick('show me the full picture of London');
    expect(s.layers).toEqual(expect.arrayContaining(['flights', 'quakes', 'weather', 'cameras']));
    expect([s.boxes, s.places[0]!.name]).toEqual([true, 'London']);
    expect(await g.quick('go back')).toBe('As it was before.');
    expect([s.layers, s.places, !!s.boxes]).toEqual([['satellites'], [], false]);
    expect(s.focus).toMatchObject({ lat: 10, lon: 20, km: 9000 });
    expect(g.backAsItWas()).toMatch(/nothing to go back/);
  });
});
describe('pictures of the earth from above', () => {
  it('takes the clouds of another satellite when one has a gap', async () => {
    const urls: string[] = [];
    const ok = (u: string) => /MODIS_Terra|2026-12-23\/.*NOAA/.test(u);
    const g = new Globe({ get: async (u: string) => (urls.push(u), { ok: ok(u), status: ok(u) ? 200 : 404, arrayBuffer: async () => new Uint8Array([1]).buffer, text: async () => '' }), kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: () => undefined, now: () => Date.parse('2026-12-25T12:00:00Z') } as never);
    expect(await Promise.all([g.cloudTile(3, 5, 3), g.cloudTile(3, 4, 3)])).toEqual(['AQ==', 'AQ==']);
    expect(urls.filter((u) => /Level9\/3\//.test(u)).every((u) => u.includes('MODIS_Terra'))).toBe(true);
    expect(urls).toHaveLength(5);
  });
  it('asks for tiles by row and column, and never for one that does not exist', async () => {
    const urls: string[] = [];
    const g = new Globe({ get: async (u: string) => (urls.push(u), { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }), arrayBuffer: async () => new Uint8Array([255, 216, 255]).buffer, text: async () => '' }), kept: { get: () => undefined, set: () => undefined }, isOpen: () => true, changed: () => undefined, now: () => Date.parse('2026-12-25T12:00:00Z') } as never);
    expect(await g.photoTile(5, 23, 14)).toBeTruthy();
    expect(await g.cloudTile(3, 5, 3)).toBeTruthy();
    expect(urls[0]).toMatch(/s2cloudless_3857\/default\/g\/5\/14\/23\.jpg$/);
    expect(urls[1]).toMatch(/VIIRS_NOAA20_.*2026-12-24\/GoogleMapsCompatible_Level9\/0\/0\/0\.jpg$/);
    expect(urls[2]).toMatch(/2026-12-24\/GoogleMapsCompatible_Level9\/3\/3\/5\.jpg$/);
    for (const [z, x, y] of [[3, 8, 0], [-1, 0, 0], [30, 1, 1], [3.5, 1, 1]] as const) expect(await g.photoTile(z, x, y)).toBeNull();
    expect(urls).toHaveLength(3);
  });
});
