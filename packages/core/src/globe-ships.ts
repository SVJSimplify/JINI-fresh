import WebSocket from 'ws';
import type { Ask, Mark } from './globe-layers.js';

/** Ships everywhere, from aisstream.io, with the user's own free key. Listens only while somebody looks at ships. */
const IDLE_MS = 3 * 60_000;
interface Told {
  MetaData?: { MMSI: number; ShipName?: string; latitude: number; longitude: number };
  Message?: { PositionReport?: { Sog: number; Cog: number } };
}

export class Ships {
  private socket?: WebSocket;
  private box = '';
  private timer?: NodeJS.Timeout;
  private readonly all = new Map<number, Mark>();

  constructor(private readonly key: () => string | undefined) {}

  async around(a: Ask): Promise<Mark[]> {
    const key = this.key();
    if (!key) return [];
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.stop(), IDLE_MS);
    this.timer.unref?.();
    const r = Math.max(2, a.km / 111);
    const boxes = a.places.length ? a.places.map((p) => [[Math.max(-90, p.lat - r), p.lon - r * 1.6], [Math.min(90, p.lat + r), p.lon + r * 1.6]]) : [[[-90, -180], [90, 180]]];
    const box = JSON.stringify(boxes);
    if (box !== this.box || !this.socket || this.socket.readyState > 1) {
      this.stop();
      this.box = box;
      const s = (this.socket = new WebSocket('wss://stream.aisstream.io/v0/stream'));
      s.on('open', () => s.send(JSON.stringify({ APIKey: key, BoundingBoxes: boxes, FilterMessageTypes: ['PositionReport'] })));
      s.on('message', (m) => this.hear(String(m)));
      s.on('error', () => undefined);
      // The first ones come within a second or two.
      await new Promise((ok) => setTimeout(ok, 2500));
    }
    const old = Date.now() - 15 * 60_000;
    for (const [k, m] of this.all) if ((m.at ?? 0) < old) this.all.delete(k);
    return [...this.all.values()].sort((x, y) => (y.fast ?? 0) - (x.fast ?? 0));
  }

  private hear(text: string): void {
    let t: Told;
    try {
      t = JSON.parse(text) as Told;
    } catch {
      return;
    }
    const [m, p] = [t.MetaData, t.Message?.PositionReport];
    if (!m || !p || !Number.isFinite(m.latitude) || !Number.isFinite(m.longitude)) return;
    const name = m.ShipName?.trim() || `Ship ${m.MMSI}`;
    const kmh = Math.round((p.Sog ?? 0) * 1.852);
    this.all.set(m.MMSI, { id: `s:${m.MMSI}`, layer: 'ships', name, lat: m.latitude, lon: m.longitude, way: p.Cog, fast: kmh, size: 0.4, at: Date.now(), info: `${name}, a ship ${kmh > 1 ? `going ${kmh} kilometres an hour` : 'that lies still'}.` });
    if (this.all.size > 4000) this.all.delete(this.all.keys().next().value!);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.socket?.close();
    this.socket = undefined;
    this.box = '';
    this.all.clear();
  }
}
