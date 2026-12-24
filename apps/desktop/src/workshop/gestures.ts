/** What a hand means. Only arithmetic: points of a hand go in, turning, pulling and taking come out. */
export interface Spot {
  x: number;
  y: number;
  z?: number;
}
export interface SeenHand {
  /** The 21 points of a hand, from 0 to 1 over the picture, as the camera sees them. */
  points: Spot[];
  side: "Left" | "Right";
}
/** What hands can do to a model. The stage does it. */
export interface Hands3D {
  readonly amount: number;
  rotate(dx: number, dy: number): void;
  scale(k: number): void;
  tilt(a: number): void;
  explode(v: number): void;
  grab(x: number, y: number): boolean;
  drag(x: number, y: number): void;
  drop(): void;
  hover(x: number, y: number): unknown;
  unhover(): void;
}
export type Doing = "" | "turn" | "zoom" | "take" | "pull" | "point";
export interface HandView {
  /** Mirrored and spread over the whole window, 0 to 1. */
  points: Spot[];
  x: number;
  y: number;
  /** 0 open, 1 closed. */
  pinch: number;
  held: boolean;
}

/** Calm when a hand rests, quick when it moves (the One Euro filter). */
export class Calm {
  private x?: number;
  private dx = 0;
  private t = 0;
  constructor(
    private readonly rest = 1.4,
    private readonly quick = 0.9
  ) {}
  next(v: number, t: number): number {
    if (this.x === undefined) return (this.t = t), (this.x = v);
    const dt = Math.max(1e-3, t - this.t);
    this.t = t;
    const a = (cut: number) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
    this.dx += a(1) * ((v - this.x) / dt - this.dx);
    // Speeds here are parts of the picture in a second, so they are small numbers.
    return (this.x += a(this.rest + this.quick * Math.abs(this.dx) * 10) * (v - this.x));
  }
}

const MARGIN = 0.12;
const spread = (v: number) => (v - MARGIN) / (1 - MARGIN * 2);
const far = (a: Spot, b: Spot, wide: number) => Math.hypot((a.x - b.x) * wide, a.y - b.y);

interface Kept {
  calm: Calm[];
  held: boolean;
  open: boolean;
  /** The palm. Fingers that close move, the palm does not, so turning goes by it. */
  palm: Spot;
  /** Where it was in the last picture. */
  x: number;
  y: number;
  seen: number;
  view: HandView;
}

export class Gestures {
  private readonly hands = new Map<string, Kept>();
  private doing: Doing = "";
  private since = 0;
  private from = { far: 0, angle: 0, amount: 0 };

  constructor(
    private readonly to: Hands3D,
    /** Width of the camera's picture for its height. */
    private readonly wide = 4 / 3
  ) {}

  /** One picture. `t` in seconds. */
  see(found: SeenHand[], t: number): { hands: HandView[]; doing: Doing } {
    const names = new Set<string>();
    for (const h of found) {
      if (h.points.length < 21) continue;
      // Two hands that are both called "Left" are still two.
      const id = names.has(h.side) ? `${h.side}2` : h.side;
      names.add(id);
      this.read(id, h.points, t);
    }
    // A hand may be missed for a picture or two without letting go.
    for (const [id, k] of this.hands) if (t - k.seen > 0.25) this.hands.delete(id);
    const all = [...this.hands.values()];
    this.act(all, t);
    return { hands: all.map((k) => k.view), doing: this.doing };
  }

  private read(id: string, p: Spot[], t: number): void {
    let k = this.hands.get(id);
    const size = Math.max(0.02, far(p[0]!, p[9]!, this.wide), far(p[5]!, p[17]!, this.wide) * 1.5);
    const gap = far(p[4]!, p[8]!, this.wide) / size;
    const long = [8, 12, 16, 20].filter((i) => far(p[i]!, p[0]!, this.wide) > far(p[i - 2]!, p[0]!, this.wide) * 1.12).length;
    if (!k) {
      k = { calm: [new Calm(), new Calm(), new Calm(), new Calm()], palm: { x: 0, y: 0 }, held: false, open: false, x: 0, y: 0, seen: t, view: { points: [], x: 0, y: 0, pinch: 0, held: false } };
      this.hands.set(id, k);
    }
    // Closing takes a firmer pinch than staying closed, so it does not flicker.
    k.held = gap < (k.held ? 0.46 : 0.27);
    k.open = !k.held && long >= 4 && gap > 0.55;
    const mid = { x: (p[4]!.x + p[8]!.x) / 2, y: (p[4]!.y + p[8]!.y) / 2 };
    const x = k.calm[0]!.next(spread(1 - mid.x), t);
    const y = k.calm[1]!.next(spread(mid.y), t);
    k.palm = { x: k.calm[2]!.next(spread(1 - (p[5]!.x + p[17]!.x + p[0]!.x) / 3), t), y: k.calm[3]!.next(spread((p[5]!.y + p[17]!.y + p[0]!.y) / 3), t) };
    k.seen = t;
    k.view = { points: p.map((q) => ({ x: spread(1 - q.x), y: spread(q.y), z: q.z })), x, y, pinch: Math.min(1, Math.max(0, (0.75 - gap) / 0.5)), held: k.held };
  }

  private act(all: Kept[], t: number): void {
    const [a, b] = all;
    const held = all.filter((k) => k.held);
    const now: Doing = held.length > 1 ? "zoom" : held.length === 1 ? (this.doing === "take" ? "take" : "turn") : all.length > 1 && all.every((k) => k.open) ? "pull" : all.length === 1 && !a!.open ? "point" : "";
    if (now !== this.doing) {
      if (this.doing === "take") this.to.drop();
      if (this.doing === "point") this.to.unhover();
      this.since = t;
      this.doing = now;
      if (now === "turn") {
        // Apart, a pinch on a part takes that part out.
        const h = held[0]!;
        if (this.to.amount > 0.12 && this.to.grab(h.view.x, h.view.y)) this.doing = "take";
      }
      if (now === "zoom" || now === "pull") this.from = { far: far(a!.palm, b!.palm, this.wide), angle: Math.atan2(b!.palm.y - a!.palm.y, (b!.palm.x - a!.palm.x) * this.wide), amount: this.to.amount };
      for (const k of all) [k.x, k.y] = [k.palm.x, k.palm.y];
      return;
    }
    if (now === "turn" || now === "take") {
      const h = held[0]!;
      if (now === "take") this.to.drag(h.view.x, h.view.y);
      else this.to.rotate((h.palm.x - h.x) * 5.2, (h.palm.y - h.y) * 3.4);
    } else if (now === "zoom") {
      const d = far(a!.palm, b!.palm, this.wide);
      const at = Math.atan2(b!.palm.y - a!.palm.y, (b!.palm.x - a!.palm.x) * this.wide);
      if (d > 0.05 && this.from.far > 0.05) this.to.scale((d / this.from.far) ** 1.2);
      let turn = at - this.from.angle;
      if (turn > Math.PI) turn -= Math.PI * 2;
      if (turn < -Math.PI) turn += Math.PI * 2;
      this.to.tilt(turn);
      this.to.rotate(((a!.palm.x + b!.palm.x - a!.x - b!.x) / 2) * 3, ((a!.palm.y + b!.palm.y - a!.y - b!.y) / 2) * 2);
      this.from = { ...this.from, far: d, angle: at };
    } else if (now === "pull") {
      const d = far(a!.palm, b!.palm, this.wide);
      // Hands that just come into the picture have not decided anything yet.
      if (t - this.since < 0.3) this.from = { ...this.from, far: d, amount: this.to.amount };
      else if (Math.abs(d - this.from.far) > 0.04) this.to.explode(this.from.amount + (d - this.from.far - Math.sign(d - this.from.far) * 0.04) * 1.9);
    } else if (now === "point") this.to.hover(a!.view.x, a!.view.y);
    for (const k of all) [k.x, k.y] = [k.palm.x, k.palm.y];
  }

  /** The camera is off: whatever was held is let go. */
  rest(): void {
    if (this.doing === "take") this.to.drop();
    if (this.doing === "point") this.to.unhover();
    this.hands.clear();
    this.doing = "";
  }
}
