/** What a hand means. Only arithmetic: points of a hand go in, turning, pulling and taking come out. */
export interface Spot {
  x: number;
  y: number;
  z?: number;
}
export interface SeenHand {
  /** The 21 points of a hand, from 0 to 1 over the picture, as the camera sees them. */
  points: Spot[];
  /** The same points in metres, around the middle of the hand. */
  world?: Spot[];
  side: "Left" | "Right";
}
/** What hands can do to a model. The stage does it. */
export interface Hands3D {
  readonly amount: number;
  hold(on: boolean): void;
  /** Seconds between two pictures of the camera. */
  rhythm?(gap: number): void;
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
  id: number;
  /** Mirrored and spread over the whole window, 0 to 1. */
  points: Spot[];
  x: number;
  y: number;
  /** 0 open, 1 closed. */
  pinch: number;
  held: boolean;
}

/** Calm when a hand rests, quick when it moves (the One Euro filter). It also knows how fast it goes. */
export class Calm {
  x?: number;
  dx = 0;
  /** How fast it went between the last two pictures, unsmoothed. */
  private step = 0;
  private raw = 0;
  private t = 0;
  constructor(
    private readonly rest = 0.9,
    private readonly quick = 24
  ) {}
  next(v: number, t: number): number {
    if (this.x === undefined) return (this.t = t), (this.raw = v), (this.x = v);
    const dt = Math.min(0.2, Math.max(1e-3, t - this.t));
    this.t = t;
    const a = (cut: number) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
    this.step = (v - this.raw) / dt;
    this.raw = v;
    this.dx += a(5) * (this.step - this.dx);
    // Trembling is slower than any movement that is meant.
    return (this.x += a(this.rest + this.quick * Math.max(0, Math.abs(this.dx) - 0.04)) * (v - this.x));
  }
  /**
   * Where it is by now, when the picture is that old. A guess, so only for a hand that really moves, and no more than
   * its last step says: one that slows down is about to stop.
   */
  ahead(by: number): number {
    const same = Math.sign(this.step) === Math.sign(this.dx);
    const speed = same ? Math.min(Math.abs(this.dx), Math.abs(this.step)) : 0;
    const sure = Math.min(1, Math.max(0, (speed - 0.15) / 0.35));
    return (this.x ?? 0) + Math.sign(this.dx) * speed * by * sure;
  }
  from(v: number): void {
    this.x = this.raw = v;
    this.dx = this.step = 0;
  }
}

const MARGIN = 0.12;
const spread = (v: number) => (v - MARGIN) / (1 - MARGIN * 2);
const far = (a: Spot, b: Spot, wide: number) => Math.hypot((a.x - b.x) * wide, a.y - b.y);
const deep = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
/** Palms this close to each other have met. In heights of the picture, like every distance here. */
const MEET = 0.36;
/** Parting this quickly, in heights of the picture a second, is a throw. */
const THROW = 1.1;
/** A hand that is gone for less than this was only missed. */
const MISSED = 0.35;

interface Kept {
  id: number;
  calm: [Calm, Calm, Calm, Calm, Calm, Calm];
  /** The tip of the first finger. Pointing goes by it. */
  tip: Spot;
  held: boolean;
  open: boolean;
  /** The first finger is out and the others are not. */
  points: boolean;
  /** Since when the fingers say something else than `held`. */
  doubt?: number;
  /** When it was last seen with its fingers up. A quick move blurs them for a picture or two. */
  openAt: number;
  /** Two hands did something together. What is left of that does nothing more. */
  spent: boolean;
  /** The palm. Fingers that close move, the palm does not, so turning goes by it. */
  palm: Spot;
  raw: Spot;
  /** Where the palm was when it last did something. */
  x: number;
  y: number;
  seen: number;
  view: HandView;
}

export class Gestures {
  private hands: Kept[] = [];
  private count = 0;
  private doing: Doing = "";
  private pair = "";
  private since = 0;
  private from = { far: 0, angle: 0, amount: 0 };
  /** Two open hands: how far apart they were at least and at most, how quickly they part, and what that led to. */
  private pull = { near: 0, wide: 0, last: 0, at: 0, speed: 0, way: "" as "" | "apart" | "together" };

  constructor(
    private readonly to: Hands3D,
    /** Width of the camera's picture for its height. */
    private readonly wide = 4 / 3
  ) {}

  /** One picture, taken at `t` in seconds. `late` is how old it is by now. */
  see(found: SeenHand[], t: number, late = 0): { hands: HandView[]; doing: Doing } {
    const free = new Set(this.hands);
    const good = found.filter((h) => h.points.length >= 21).slice(0, 2);
    // Which is which goes by where they were. What the camera calls left and right changes its mind at times.
    const pairs = good.flatMap((h, i) => this.hands.map((k) => ({ i, k, d: far(palmOf(h.points), k.raw, this.wide) }))).sort((a, b) => a.d - b.d);
    const who = new Map<number, Kept>();
    for (const { i, k, d } of pairs) if (!who.has(i) && free.has(k) && d < 0.6) (who.set(i, k), free.delete(k));
    good.forEach((h, i) => this.read(who.get(i), h, t, late));
    this.hands = this.hands.filter((k) => t - k.seen <= MISSED);
    this.act(this.hands.filter((k) => k.seen === t), t);
    return { hands: this.hands.map((k) => k.view), doing: this.doing };
  }

  private read(was: Kept | undefined, h: SeenHand, t: number, late: number): void {
    const p = h.points;
    const w = h.world?.length === p.length ? h.world : undefined;
    const size = Math.max(0.02, far(p[0]!, p[9]!, this.wide), far(p[5]!, p[17]!, this.wide) * 1.5);
    const flat = far(p[4]!, p[8]!, this.wide) / size;
    // Fingers that point at the camera look close together and are not. Depth tells, roughly: fingers that touch
    // are said to be up to five centimetres apart.
    const cm = w ? deep(w[4]!, w[8]!) * 100 : 0;
    const out = [8, 12, 16, 20].filter((i) => (w ? deep(w[i]!, w[0]!) > deep(w[i - 2]!, w[0]!) * 1.1 : far(p[i]!, p[0]!, this.wide) > far(p[i - 2]!, p[0]!, this.wide) * 1.12));
    const long = out.length;
    const raw = palmOf(p);
    const k: Kept = was ?? { id: ++this.count, calm: [new Calm(), new Calm(), new Calm(), new Calm(), new Calm(), new Calm()], tip: raw, held: false, open: false, points: false, openAt: -9, spent: false, palm: raw, raw, x: 0, y: 0, seen: t, view: { id: 0, points: [], x: 0, y: 0, pinch: 0, held: false } };
    if (!was) this.hands.push(k);

    // Closing takes a firmer pinch than staying closed, and one odd picture does not change it.
    const closed = k.held ? flat < 0.5 && cm < 8 : flat < 0.29 && cm < 6;
    if (closed === k.held) k.doubt = undefined;
    else {
      k.doubt ??= t;
      if (t - k.doubt >= (k.held ? 0.07 : 0.03)) {
        k.held = closed;
        k.doubt = undefined;
        if (!closed) k.spent = false;
      }
    }
    if (!k.held && !closed && long >= 3 && flat > 0.45) k.openAt = t;
    k.open = !k.held && !closed && t - k.openAt < 0.22;
    k.points = out.includes(8) && !out.includes(16) && !out.includes(20);

    // No palm is that quick, not even in a hurry: it was found again somewhere else.
    if (was && far(raw, k.raw, this.wide) > 0.12 + (t - k.seen) * 9) {
      const now = [spread(1 - (p[4]!.x + p[8]!.x) / 2), spread((p[4]!.y + p[8]!.y) / 2), spread(1 - raw.x), spread(raw.y), spread(1 - p[8]!.x), spread(p[8]!.y)];
      k.calm.forEach((c, i) => c.from(now[i]!));
      [k.x, k.y] = [now[2]!, now[3]!];
    }
    k.raw = raw;
    const by = Math.min(0.07, Math.max(0, late)) * 0.7;
    const at = (i: 0 | 1 | 2 | 3 | 4 | 5, v: number) => (k.calm[i].next(v, t), k.calm[i].ahead(by));
    const x = at(0, spread(1 - (p[4]!.x + p[8]!.x) / 2));
    const y = at(1, spread((p[4]!.y + p[8]!.y) / 2));
    k.palm = { x: at(2, spread(1 - raw.x)), y: at(3, spread(raw.y)) };
    k.tip = { x: at(4, spread(1 - p[8]!.x)), y: at(5, spread(p[8]!.y)) };
    k.seen = t;
    // The drawn hand goes the same way ahead as what it holds.
    const [mx, my] = [k.palm.x - spread(1 - raw.x), k.palm.y - spread(raw.y)];
    k.view = { id: k.id, points: p.map((q) => ({ x: spread(1 - q.x) + mx, y: spread(q.y) + my, z: q.z })), x, y, pinch: Math.min(1, Math.max(0, (0.75 - flat) / 0.55)), held: k.held };
  }

  private act(all: Kept[], t: number): void {
    // Missed in this picture: whatever goes on, waits.
    if (all.length < this.hands.length && this.doing && this.doing !== "point") return;
    const [a, b] = all;
    const held = all.filter((k) => k.held && !k.spent);
    const now: Doing = held.length > 1 ? "zoom" : held.length === 1 && !all.some((k) => k.spent) ? (this.doing === "take" ? "take" : "turn") : all.length > 1 && all.every((k) => k.open) ? "pull" : all.length === 1 && !a!.open && !a!.held && a!.doubt === undefined && a!.points ? "point" : "";
    const pair = now === "point" || now === "" ? "" : (held.length ? held : all).map((k) => k.id).sort().join();
    const mark = () => all.forEach((k) => ([k.x, k.y] = [k.palm.x, k.palm.y]));
    if (now !== this.doing || pair !== this.pair) {
      this.leave(now);
      if (this.doing === "zoom") for (const k of all) k.spent = k.held;
      const next = this.doing === "zoom" && now === "turn" ? "" : now;
      this.since = t;
      this.doing = next;
      this.pair = pair;
      if (next === "turn") {
        // Apart, a pinch on a part takes that part out.
        const h = held[0]!;
        if (this.to.amount > 0.12 && this.to.grab(h.view.x, h.view.y)) this.doing = "take";
      }
      if (this.doing === "turn" || this.doing === "zoom") this.to.hold(true);
      if (next === "zoom" || next === "pull") this.from = { ...this.between(a!, b!), amount: this.to.amount };
      if (next === "pull") this.pull = { near: this.from.far, wide: this.from.far, last: this.from.far, at: t, speed: 0, way: "" };
      return mark();
    }
    if (now === "take") this.to.drag(held[0]!.view.x, held[0]!.view.y);
    else if (now === "turn") {
      const h = held[0]!;
      this.to.rotate((h.palm.x - h.x) * 5.2, (h.palm.y - h.y) * 3.4);
    } else if (now === "zoom") {
      const { far: d, angle } = this.between(a!, b!);
      if (d > 0.05 && this.from.far > 0.05) this.to.scale((d / this.from.far) ** 1.2);
      this.to.tilt(((angle - this.from.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      this.to.rotate(((a!.palm.x + b!.palm.x - a!.x - b!.x) / 2) * 3, ((a!.palm.y + b!.palm.y - a!.y - b!.y) / 2) * 2);
      this.from = { ...this.from, far: d, angle };
    } else if (now === "pull") {
      this.part(this.between(a!, b!).far, t);
    } else if (now === "point") this.to.hover(a!.tip.x, a!.tip.y);
    // The ring goes where the finger points.
    if (this.doing === "point") [a!.view.x, a!.view.y] = [a!.tip.x, a!.tip.y];
    mark();
  }

  /**
   * Hands that go apart take it to pieces, as far as they go, and it stays that way: they may sink, rest or come back a
   * little, as hands do. Only hands that meet put it together again.
   */
  private part(d: number, t: number): void {
    const p = this.pull;
    const dt = Math.max(0.001, t - p.at);
    p.speed += ((d - p.last) / dt - p.speed) * (1 - Math.exp(-dt / 0.05));
    p.last = d;
    p.at = t;
    p.near = Math.min(p.near, d);
    p.wide = Math.max(p.wide, d);
    if (p.way !== "together" && d < MEET && p.wide - d > 0.12) {
      this.to.explode(0);
      // From here they may go apart again.
      Object.assign(p, { way: "together", near: d, wide: d });
      this.from.amount = 0;
    } else if (d - p.near > 0.07 && p.speed > 0.05) {
      if (p.way === "together") p.wide = d;
      p.way = "apart";
      this.to.explode(Math.max(this.to.amount, Math.min(1, this.from.amount + (p.wide - p.near - 0.05) * 1.9)));
    }
  }

  private between(a: Kept, b: Kept): { far: number; angle: number } {
    // Always the same way round, or the angle would turn over when the two change places in the list.
    const [l, r] = a.id < b.id ? [a, b] : [b, a];
    return { far: far(l.palm, r.palm, this.wide), angle: Math.atan2(r.palm.y - l.palm.y, (r.palm.x - l.palm.x) * this.wide) };
  }

  private leave(next: Doing): void {
    // Nearly all the way is meant all the way.
    if (this.doing === "pull" && this.pull.way === "apart" && this.to.amount > 0.8) this.to.explode(1);
    // Thrown apart so quickly that the camera lost them: that was meant all the way.
    if (this.doing === "pull" && this.pull.way === "apart" && this.pull.speed > THROW) this.to.explode(1);
    // Hands that meet cover each other, and then the camera sees one or none.
    if (this.doing === "pull" && this.pull.way !== "together" && this.pull.last < MEET * 1.6 && this.pull.speed < -0.35 && this.pull.wide - this.pull.last > 0.2) this.to.explode(0);
    if (this.doing === "take") this.to.drop();
    if (this.doing === "point" && next !== "point") this.to.unhover();
    if (this.doing === "turn" || this.doing === "zoom") this.to.hold(false);
  }

  /** The hands are gone, or the camera is off: whatever was held is let go. */
  rest(): void {
    this.leave("");
    this.hands = [];
    this.doing = this.pair = "";
  }
}
const palmOf = (p: Spot[]): Spot => ({ x: (p[5]!.x + p[17]!.x + p[0]!.x) / 3, y: (p[5]!.y + p[17]!.y + p[0]!.y) / 3 });
