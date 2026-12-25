import { beforeEach, describe, expect, it } from 'vitest';
import { bearing, fromKartaView, fromPanoramax, googleStreet, Street } from '../src/globe-street.js';

const HERE = { lat: 17.3616, lon: 78.4747 };
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const item = (id: string, lat: number, lon: number, x = {}) => ({ id, collection: 's1', geometry: { coordinates: [lon, lat] }, properties: { datetime: '2025-08-11T07:54:47+00:00', 'view:azimuth': 370, license: 'CC-BY-SA-4.0', 'geovisio:producer': 'asha', 'pers:interior_orientation': { field_of_view: 360 } }, assets: { sd: { href: `https://panoramax.example.org/${id}/sd.jpg` } }, links: [{ rel: 'next', href: 'https://x/api/collections/s1/items/two' }], ...x });
const shot = (i: number, x = {}) => ({ id: 900 + i, sequenceId: 7, sequenceIndex: String(i), lat: String(17.3616 + i * 0.0001), lng: '78.4747', heading: '0', projection: 'PLANE', shotDate: '2019-03-02 10:00:00.000', storage: 'storage2', filepathProc: `2019/3/2/proc/${i}.jpg`, filepathLTh: `2019/3/2/lth/${i}.jpg`, ...x });

let asked: string[];
let gone: RegExp;
let pano: unknown[];
let kart: unknown[] | undefined;
const get = async (url: string) => {
  asked.push(url);
  const u = new URL(url);
  const say = (b: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(b) });
  if (u.hostname === 'api.panoramax.xyz') return say({ features: u.searchParams.get('ids') === 'two' ? [item('two', 17.3618, 78.4747)] : pano });
  if (u.hostname === 'api.kartaview.org') {
    if (!kart) return { ok: false, status: 500, text: async () => '' };
    return say({ result: { data: u.pathname.includes('/sequence/') ? (u.searchParams.get('page') === '1' ? [shot(4), shot(3), shot(6)] : []) : kart } });
  }
  const file = u.hostname === 'cdn.kartaview.org' ? Buffer.from(u.pathname.split('/').at(-1)!, 'base64url').toString() : url;
  return gone.test(file) ? { ok: false, status: 404, text: async () => '' } : { ok: true, status: 200, text: async () => '', arrayBuffer: async () => new Uint8Array(jpg).buffer };
};

describe('photos of the street', () => {
  let s: Street;
  beforeEach(() => ([asked, gone, pano, kart, s] = [[], /never/, [], [], new Street(get)]));

  it('reads both services', () => {
    expect(fromPanoramax(item('one', 17.36, 78.47))).toMatchObject({ id: 'p:one', way: 10, round: true, by: 'asha', licence: 'CC BY-SA 4.0', next: 'two', taken: Date.parse('2025-08-11T07:54:47Z') });
    expect(fromPanoramax(item('x', 1, 1, { properties: { 'geovisio:producer': 'a@b.org', license: 'proprietary' } }))).toMatchObject({ by: undefined, round: false, licence: 'licence at the source' });
    const k = fromKartaView(shot(3))!;
    // No compass, and no photo straight from the storage, which does not answer.
    expect(k).toMatchObject({ id: 'k:903', way: undefined, index: 3, drive: '7' });
    expect(Buffer.from(k.files[0]!.split('/').at(-1)!, 'base64url').toString()).toBe('https://storage2.openstreetcam.org/files/photo/2019/3/2/proc/3.jpg');
  });
  it('fetches nothing from the home network, whatever a service says', () => {
    for (const href of ['https://192.168.1.1/a.jpg', 'https://localhost/a.jpg', 'http://open.example/a.jpg', 'file:///etc/passwd']) expect(fromPanoramax(item('x', 1, 1, { assets: { sd: { href } } }))).toBeUndefined();
    expect(fromKartaView(shot(1, { storage: 'evil', filepathProc: 'x', fileurlProc: 'https://evil.example/a.jpg', fileurlLTh: '' }))).toBeUndefined();
  });
  it('takes the near one, and one all around before a flat one next to it', async () => {
    pano = [item('far', 17.3645, 78.4747), item('round', 17.3618, 78.4747)];
    kart = [shot(0)];
    expect(await s.at(HERE)).toMatchObject({ id: 'p:round', far: 22 });
    expect(await s.picture('p:round')).toMatch(/^data:image\/jpeg;base64,/);
    // It was there from the search already.
    expect(asked.filter((u) => u.includes('round/sd'))).toHaveLength(1);
  });
  it('goes on to the next when the file is gone, and says when there is none', async () => {
    kart = [shot(0), shot(1)];
    gone = /\/0\.jpg$/;
    expect(await s.at(HERE)).toMatchObject({ id: 'k:901' });
    gone = /jpg/;
    expect(await new Street(get).at(HERE)).toBeUndefined();
  });
  it('drives along', async () => {
    kart = [shot(4)];
    const a = (await s.at(HERE))!;
    expect(await s.step(a.id, 1)).toMatchObject({ id: 'k:906', way: 0 });
    expect(await s.step(a.id, -1)).toMatchObject({ id: 'k:903' });
    expect(await s.step('k:903', -1)).toBeUndefined();
    pano = [item('one', 17.3616, 78.4747)];
    expect(await s.step((await s.at(HERE))!.id, 1)).toMatchObject({ id: 'p:two' });
  });
  it('one service is enough, none is said', async () => {
    kart = undefined;
    pano = [item('one', 17.3616, 78.4747)];
    expect(await s.at(HERE)).toMatchObject({ id: 'p:one' });
    await expect(new Street(async () => ({ ok: false, status: 500, text: async () => '' })).at(HERE)).rejects.toThrow('do not answer');
  });
  it('knows the way to Google, and directions', () => {
    expect(googleStreet({ ...HERE, way: 270 })).toBe('https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=17.361600%2C78.474700&heading=-90');
    expect(bearing({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(90, 5);
  });
});
