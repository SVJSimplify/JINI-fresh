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
  /** For the extra movements. What cannot do one of them, leaves it out. */
  shift?(dx: number, dy: number): void;
  flip?(way: 1 | -1): void;
  save?(): void;
  reset?(): void;
  swap?(): void;
  still?(): void;
  /** Goes close to what is there, if there is something. */
  near?(x: number, y: number): boolean;
}
export type Doing = "" | "turn" | "zoom" | "take" | "pull" | "point" | "move";

/** Movements that are off until somebody switches them on: the more there are, the easier one is taken for another. */
export const EXTRAS = ["twist", "fist", "swipe", "thumb", "home", "peace", "stop", "city"] as const;
export type Extra = (typeof EXTRAS)[number];
/** One arm as the body model sees it, 0 to 1 over the picture. */
export interface Arm {
  shoulder: Spot;
  elbow: Spot;
  wrist: Spot;
  /** How sure the model is that the wrist is there. */
  sure: number;
}
export interface HandView {
  id: number;
  /** Mirrored and spread over the whole window, 0 to 1. */
  points: Spot[];
  x: number;
  y: number;
  /** 0 open, 1 closed. */
  pinch: number;
  held: boolean;
  /** The camera does not see it right now. It is drawn where it should be. */
  guess?: boolean;
  /** From the shoulder over the elbow to the wrist. */
  arm?: Spot[];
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
/** One that went behind the other hand comes out again. That takes longer. */
const COVERED = 0.8;
/** Hands this near to each other cover each other. */
const NEAR = 0.42;
/** So long what the body model saw last still counts. */
const FRESH = 0.35;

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
  /** How the palm goes, in pictures a second. */
  v: Spot;
  /** Counts for right, and against it for left. */
  side: number;
  /** The wrist, as the camera sees it. */
  root: Spot;
  /** Whose arm it hangs on, and where the palm is from that wrist. */
  arm?: { i: number; x: number; y: number };
  covered: boolean;
  /** How many fingers are out, and how the hand leans. */
  long: number;
  lean: number;
  /** The hand is a fist, and since when. */
  fist: boolean;
  sign: string;
  signAt: number;
  signed: boolean;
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

  /** The extra movements that are switched on. */
  extra = new Set<Extra>();
  private arms: { t: number; all: Arm[] } = { t: -9, all: [] };
  private swiped = -9;
  /** How the palm went lately, to tell a swipe from a hand on its way somewhere. */
  private trail: { x: number; y: number; t: number }[] = [];
  private roll = 0;

  constructor(
    private readonly to: Hands3D,
    /** Width of the camera's picture for its height. */
    private readonly wide = 4 / 3
  ) {}

  /** What the body model saw. It comes less often than hands do. */
  limbs(all: Arm[], t: number): void {
    this.arms = { t, all };
    for (const k of this.hands) if (t - k.seen < 0.2) this.hang(k);
  }
  private wrist(i: number, t: number): Spot | undefined {
    const a = this.arms.all[i];
    return a && t - this.arms.t < FRESH && a.sure > 0.5 ? a.wrist : undefined;
  }
  /** Finds out which arm a hand hangs on. It stays that way, unless another one fits much better. */
  private hang(k: Kept): void {
    const d = this.arms.all.map((a) => (a.sure > 0.5 ? far(a.wrist, k.root, this.wide) : 9));
    const best = d[0]! <= (d[1] ?? 9) ? 0 : 1;
    if (!((d[best] ?? 9) < 0.16) || (d[1 - best] ?? 9) < d[best]! * 1.6) return;
    const w = this.arms.all[best]!.wrist;
    k.arm = { i: best, x: k.raw.x - w.x, y: k.raw.y - w.y };
  }
  /** Where a hand is by now, going on as it went or by the wrist it hangs on. */
  private guess(k: Kept, t: number): Spot {
    const w = k.arm && this.wrist(k.arm.i, t);
    if (w && this.arms.t > k.seen) return { x: w.x + k.arm!.x, y: w.y + k.arm!.y };
    const by = 0.22 * (1 - Math.exp(-(t - k.seen) / 0.22));
    return { x: k.raw.x + k.v.x * by, y: k.raw.y + k.v.y * by };
  }

  /** One picture, taken at `t` in seconds. `late` is how old it is by now. */
  see(found: SeenHand[], t: number, late = 0): { hands: HandView[]; doing: Doing } {
    const free = new Set(this.hands);
    const good = found.filter((h) => h.points.length >= 21).slice(0, 2);
    // Which is which goes by where they were. What the camera calls left and right changes its mind at times.
    const cost = (h: SeenHand, k: Kept): number => {
      const p = palmOf(h.points);
      const d = Math.min(far(p, this.guess(k, t), this.wide), t - k.seen < 0.12 ? far(p, k.raw, this.wide) : 9);
      const right = h.side === "Right" ? 1 : -1;
      const w = k.arm && this.wrist(1 - k.arm.i, t);
      const own = k.arm && this.wrist(k.arm.i, t);
      // On the other arm, or the other kind of hand: only if nothing else fits.
      const other = w && own && far(w, h.points[0]!, this.wide) < far(own, h.points[0]!, this.wide) * 0.5 ? 0.35 : 0;
      return d + other + (Math.abs(k.side) > 6 && Math.sign(k.side) !== right ? 0.1 : 0);
    };
    const who = new Map<number, Kept>();
    if (good.length === 2 && this.hands.length === 2) {
      // Both ways round, and the one that fits better altogether. The nearest first would mix them up when they cross.
      const c = good.map((h) => this.hands.map((k) => cost(h, k)));
      const same = c[0]![0]! + c[1]![1]! <= c[0]![1]! + c[1]![0]!;
      good.forEach((_, i) => {
        const j = same ? i : 1 - i;
        if (c[i]![j]! < 0.75) (who.set(i, this.hands[j]!), free.delete(this.hands[j]!));
      });
    } else {
      const pairs = good.flatMap((h, i) => this.hands.map((k) => ({ i, k, d: cost(h, k) }))).sort((a, b) => a.d - b.d);
      for (const { i, k, d } of pairs) if (!who.has(i) && free.has(k) && d < 0.6) (who.set(i, k), free.delete(k));
    }
    good.forEach((h, i) => this.read(who.get(i), h, t, late));
    const here = this.hands.filter((k) => k.seen === t);
    this.hands = this.hands.filter((k) => {
      if (k.seen === t) return true;
      k.covered ||= here.some((o) => far(o.raw, this.guess(k, t), this.wide) < NEAR);
      // Behind the other hand, or still on an arm that can be seen: it is not gone.
      return t - k.seen <= (k.covered && here.length ? COVERED : MISSED);
    });
    for (const k of this.hands) if (k.seen !== t) this.carry(k, t);
    this.act(here, t);
    for (const k of this.hands) k.view.arm = this.sleeve(k, t);
    return { hands: this.hands.map((k) => k.view), doing: this.doing };
  }

  /** A hand that is not seen goes on in the drawing, instead of standing still and then jumping. */
  private carry(k: Kept, t: number): void {
    const g = this.guess(k, t);
    const [dx, dy] = [spread(1 - g.x) - k.palm.x, spread(g.y) - k.palm.y];
    k.palm = { x: k.palm.x + dx, y: k.palm.y + dy };
    const v = k.view;
    k.view = { ...v, points: v.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })), x: v.x + dx, y: v.y + dy, guess: true };
  }
  private sleeve(k: Kept, t: number): Spot[] | undefined {
    const a = k.arm && t - this.arms.t < 0.6 ? this.arms.all[k.arm.i] : undefined;
    if (!a) return undefined;
    // The end of the arm is the hand itself: that is newer than what the body model saw.
    return [a.shoulder, a.elbow].map((s) => ({ x: spread(1 - s.x), y: spread(s.y) })).concat({ x: k.view.points[0]!.x, y: k.view.points[0]!.y });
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
    const k: Kept = was ?? { id: ++this.count, calm: [new Calm(), new Calm(), new Calm(), new Calm(), new Calm(), new Calm()], tip: raw, held: false, open: false, points: false, openAt: -9, spent: false, palm: raw, raw, x: 0, y: 0, seen: t, root: p[0]!, v: { x: 0, y: 0 }, side: 0, covered: false, long: 0, lean: 0, fist: false, sign: "", signAt: t, signed: false, view: { id: 0, points: [], x: 0, y: 0, pinch: 0, held: false } };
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
    k.points = out.includes(8) && !out.includes(16) && !out.includes(20) && !(this.extra.has("peace") && out.includes(12));
    k.long = long;
    k.side = Math.max(-30, Math.min(30, k.side + (h.side === "Right" ? 1 : -1)));
    k.lean = Math.atan2(p[9]!.y - p[0]!.y, (p[9]!.x - p[0]!.x) * this.wide);
    k.fist = long === 0 && !closed;

    // No palm is that quick, not even in a hurry: it was found again somewhere else.
    if (was && far(raw, k.raw, this.wide) > 0.12 + (t - k.seen) * 9) {
      const now = [spread(1 - (p[4]!.x + p[8]!.x) / 2), spread((p[4]!.y + p[8]!.y) / 2), spread(1 - raw.x), spread(raw.y), spread(1 - p[8]!.x), spread(p[8]!.y)];
      k.calm.forEach((c, i) => c.from(now[i]!));
      [k.x, k.y] = [now[2]!, now[3]!];
    }
    if (was && t > k.seen) {
      const dt = t - k.seen;
      const a = 1 - Math.exp(-dt / 0.06);
      const most = (v: number) => Math.max(-3, Math.min(3, v));
      k.v = { x: k.v.x + (most((raw.x - k.raw.x) / dt) - k.v.x) * a, y: k.v.y + (most((raw.y - k.raw.y) / dt) - k.v.y) * a };
    }
    k.raw = raw;
    k.root = p[0]!;
    k.covered = false;
    if (t - this.arms.t < 0.2) this.hang(k);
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
    if (this.more(all, t)) return;
    const now: Doing = this.extra.has("fist") && !held.length && all.length === 1 && a!.fist && t - a!.signAt > 0.12 ? "move" : held.length > 1 ? "zoom" : held.length === 1 && !all.some((k) => k.spent) ? (this.doing === "take" ? "take" : "turn") : all.length > 1 && all.every((k) => k.open) ? "pull" : all.length === 1 && !a!.open && !a!.held && a!.doubt === undefined && a!.points ? "point" : "";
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
        this.roll = h.lean;
        if (this.extra.has("city") && this.to.near?.(h.view.x, h.view.y)) h.spent = true;
        else if (this.to.amount > 0.12 && this.to.grab(h.view.x, h.view.y)) this.doing = "take";
      }
      if (this.doing === "turn" || this.doing === "zoom") this.to.hold(true);
      if (next === "move") this.trail = [];
      if (next === "zoom" || next === "pull") this.from = { ...this.between(a!, b!), amount: this.to.amount };
      if (next === "pull") this.pull = { near: this.from.far, wide: this.from.far, last: this.from.far, at: t, speed: 0, way: "" };
      return mark();
    }
    if (now === "take") this.to.drag(held[0]!.view.x, held[0]!.view.y);
    else if (now === "turn") {
      const h = held[0]!;
      this.to.rotate((h.palm.x - h.x) * 5.2, (h.palm.y - h.y) * 3.4);
      if (this.extra.has("twist")) {
        const by = ((h.lean - this.roll + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        // A wrist is never quite still. Only what goes beyond that turns it, and then all of it does.
        if (Math.abs(by) > 0.1) (this.to.tilt(-(by - Math.sign(by) * 0.1)), (this.roll = h.lean - Math.sign(by) * 0.1));
      }
    } else if (now === "move") {
      this.to.shift?.(a!.palm.x - a!.x, a!.palm.y - a!.y);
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

  /** The extra movements that are one sign, not something one goes on doing. True: this picture is used up. */
  private more(all: Kept[], t: number): boolean {
    if (!this.extra.size) return false;
    const a = all.length === 1 ? all[0]! : undefined;
    const p = a?.view.points;
    const sign = !a || a.held ? "" : a.long === 0 && p![4]!.y < p![6]!.y - 0.05 && p![4]!.y < p![0]!.y - 0.12 ? "thumb" : a.fist ? "fist" : a.long === 2 && !a.points && p![8]!.y < p![0]!.y && p![12]!.y < p![0]!.y && p![16]!.y > p![12]!.y ? "peace" : a.open && a.long === 4 ? "stop" : "";
    for (const k of all) if (k !== a || sign !== k.sign) (k.sign = k === a ? sign : ""), (k.signAt = t), (k.signed = false);
    if (a) {
      const still = Math.hypot(a.v.x, a.v.y);
      const since = t - a.signAt;
      const does = (e: Extra, after: number, f?: () => void) => this.extra.has(e) && sign === e && !a.signed && since > after && still < 0.25 && f && (f(), (a.signed = true));
      if (does("thumb", 0.6, this.to.save?.bind(this.to)) || does("peace", 0.6, this.to.swap?.bind(this.to)) || does("stop", 0.9, this.to.still?.bind(this.to))) return true;
      if (sign === "thumb" && this.extra.has("thumb")) return true;
    }
    if (this.extra.has("swipe") && a?.open && !this.doing) {
      this.trail = [...this.trail.filter((s) => t - s.t < 0.35), { x: a.palm.x, y: a.palm.y, t }];
      const [f, l] = [this.trail[0]!, this.trail.at(-1)!];
      const [dx, dy] = [l.x - f.x, l.y - f.y];
      // Far, quick, and across rather than up. The way back does not count as another one.
      if (Math.abs(dx) > 0.34 && Math.abs(dy) < Math.abs(dx) * 0.5 && this.trail.length > 3 && t - this.swiped > 0.9) {
        this.swiped = t;
        this.trail = [];
        this.to.flip?.(dx > 0 ? -1 : 1);
        return true;
      }
    } else if (!a?.open) this.trail = [];
    return false;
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
      // Palms that meet when it is whole already: back to how it was at the start.
      if (this.extra.has("home") && this.to.amount < 0.03) this.to.reset?.();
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
    if (this.doing === "pull" && this.pull.way !== "together" && this.pull.last < MEET * 1.6 && this.pull.speed < -0.35 && this.pull.wide - this.pull.last > 0.2) (this.extra.has("home") && this.to.amount < 0.03 && this.to.reset?.(), this.to.explode(0));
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
