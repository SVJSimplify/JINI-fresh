import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NEWS, newsOf, newsPage, noteVersion } from '../src/news.js';
import { Jini } from '../src/orchestrator.js';
import { PLACES, placeNotApp, placeOf, placesPage, wantsPlace } from '../src/places.js';

describe("Jini's own screens", () => {
  it.each([
    ['the 3D workshop', 'workshop'], ['3d work shop', 'workshop'], ['three D workshop', 'workshop'], ['3-D workshop', 'workshop'], ['hologram workshop', 'workshop'], ['workshop', 'workshop'], ['3D', 'workshop'],
    ['your terminal', 'terminal'], ['the terminal screen', 'terminal'], ['agents', 'agents'], ['your memory', 'memory'], ['Jini settings', 'settings'], ['voice settings', 'settings'], ['plan map', 'visual']
  ])('%s', (said, id) => expect(placeOf(said)?.id).toBe(id));
  it.each(['3D Viewer', '3D Builder', 'Paint 3D', 'Terminal', 'Settings', 'Notepad', 'Phone Link', 'VMware Workstation', 'Blender', ''])('%s is left to Windows', (n) => expect(placeOf(n)).toBeUndefined());
  it('only what cannot be a program is taken from "open an app"', () => {
    expect(placeNotApp('3D Workshop')?.id).toBe('workshop');
    expect(placeNotApp('Phone')).toBeUndefined();
    expect(placeNotApp('your phone screen')?.id).toBe('devices');
  });
  it('a plain wish is done at once, more than that is left to the model', () => {
    for (const s of ['Open the 3D workshop.', 'hey Jini, can you open the workshop please', 'show me the workshop', 'Go to your terminal', 'take me to the agents']) expect([s, !!wantsPlace(s)]).toEqual([s, true]);
    for (const s of ['open the workshop and build me a car', 'open 3D Viewer', 'open Windows settings', 'open Windows Terminal', 'show me the phone', 'what is the workshop', 'build a workshop in 3D', 'open']) expect([s, !!wantsPlace(s)]).toEqual([s, false]);
  });
  it('tells the model about every one of them', () => {
    for (const p of PLACES) expect(placesPage()).toContain(`(${p.id})`);
  });
  it('knows every screen the window has, by the same name', () => {
    // A new screen that Jini was not told about does not get into a build.
    const nav = readFileSync(join(__dirname, '../../../apps/desktop/src/nav.ts'), 'utf8');
    const there = [...nav.matchAll(/\{ id: "(\w+)", label: "([^"]+)"/g)].map((m) => `${m[1]}: ${m[2]}`);
    expect(there.length).toBeGreaterThan(15);
    expect(PLACES.map((p) => `${p.id}: ${p.label}`).sort()).toEqual(there.sort());
  });
  it('"pull the workshop up" as well as "pull up the workshop"', () => {
    for (const s of ['pull up the workshop', 'pull the 3D workshop up', 'Hey Jini, bring your terminal back up please', 'pull your memory up']) expect([s, !!wantsPlace(s)]).toEqual([s, true]);
    for (const s of ['pull the volume up', 'pull my shoes up']) expect([s, !!wantsPlace(s)]).toEqual([s, false]);
  });
  it('knows what the last update brought, and for how long it is new', () => {
    const kept = new Map<string, unknown>();
    const store = { getSetting: <T,>(k: string) => kept.get(k) as T | undefined, setSetting: (k: string, v: unknown) => void kept.set(k, v) };
    noteVersion(store, '0.1.90', true, 0);
    expect(newsOf(store, 1).items).toEqual([]);
    kept.set('news.seen', { version: '0.1.104', count: NEWS.length - 1 });
    noteVersion(store, '0.1.107', false, 1000);
    noteVersion(store, '0.1.107', false, 2000);
    expect(newsOf(store, 3000)).toEqual({ version: '0.1.107', from: '0.1.104', at: 1000, items: NEWS.slice(-1) });
    expect(newsPage(newsOf(store, 3000))).toContain(NEWS.at(-1)!);
    noteVersion(store, '0.1.108', false, 4000);
    expect(newsOf(store, 5000)).toMatchObject({ version: '0.1.108', items: NEWS.slice(-1) });
    expect(newsOf(store, 40 * 86400_000).items).toEqual([]);
  });
  it('opens in the window, and not when there is none', async () => {
    const j = new Jini({ dbPath: ':memory:', env: { HOME: mkdtempSync(join(tmpdir(), 'places-')) }, dataDir: mkdtempSync(join(tmpdir(), 'places-')), launcher: async () => undefined });
    const went: string[] = [];
    j.on('event', (e: { type: string; place?: string }) => e.type === 'ui.go' && went.push(e.place!));
    expect(j.toPlace('workshop')).toBe(false);
    j.windowsOpen = () => 1;
    expect((await j.handle('open the 3D workshop')).reply).toBe('Here is the workshop.');
    const r = await j.tools.call('open_app', { app: '3D Workshop' }, { signal: AbortSignal.timeout(5000), actor: 'jini', origin: 'user' });
    expect(r).toMatchObject({ status: 'ok' });
    expect(went).toEqual(['workshop', 'workshop']);
    j.close();
  });
});
