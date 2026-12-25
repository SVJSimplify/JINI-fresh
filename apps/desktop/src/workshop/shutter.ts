/**
 * In dim light a webcam keeps its shutter open longer, and then it can only take ten or fifteen pictures a second.
 * For hands, a darker picture is better than a late one. So when the camera is slow, its shutter is set by hand,
 * and given back to it afterwards: cameras remember this, also for other programs.
 */
type Range = { min: number; max: number; step?: number };
type Caps = { exposureMode?: string[]; exposureTime?: Range; brightness?: Range; iso?: Range; frameRate?: Range };
type Now = { exposureMode?: string; exposureTime?: number; brightness?: number; iso?: number };
export interface Lens {
  getCapabilities?(): unknown;
  getSettings(): unknown;
  applyConstraints(c: MediaTrackConstraints): Promise<void>;
}

/** A 40th of a second, in the ten-thousandths the camera counts in. That leaves room for thirty pictures. */
const OPEN = 250;
const SLOW = 22;
/** Long enough for the camera to get going, or to show what the change did. */
const WAIT_MS = 2500;

export class Shutter {
  private since = 0;
  private state: "watching" | "trying" | "kept" | "given up" = "watching";
  private before: Now = {};
  private slow = 0;

  constructor(private readonly lens: Lens) {}

  get helps(): boolean {
    return this.state === "kept";
  }

  /** Told how many pictures a second the camera gives, as often as somebody knows. */
  see(rate: number, now: number): void {
    if (!rate || this.state === "kept" || this.state === "given up") return;
    if (!this.since) this.since = now;
    if (now - this.since < WAIT_MS) return;
    if (this.state === "trying") {
      // Darker and no quicker would be the worst of both.
      if (rate > this.slow * 1.25) this.state = "kept";
      else (this.state = "given up"), void this.back();
      return;
    }
    if (rate >= SLOW) return void (this.since = now);
    void this.shorten(rate, now);
  }

  private async shorten(rate: number, now: number): Promise<void> {
    this.state = "given up";
    const can = (this.lens.getCapabilities?.() ?? {}) as Caps;
    this.before = this.lens.getSettings() as Now;
    const t = can.exposureTime;
    if (!can.exposureMode?.includes("manual") || !t || t.min > 333) return;
    const step = t.step || 1;
    const time = Math.min(t.max, Math.max(t.min, t.min + Math.round((OPEN - t.min) / step) * step));
    const more = (r: Range | undefined, part: number) => (r && r.max > r.min ? r.min + (r.max - r.min) * part : undefined);
    try {
      await this.lens.applyConstraints({ advanced: [{ exposureMode: "manual", exposureTime: time } as MediaTrackConstraintSet] });
      // What the shutter takes away in light, the camera can partly give back by itself.
      const light = { ...(can.iso ? { iso: more(can.iso, 0.8) } : {}), ...(can.brightness ? { brightness: Math.max(this.before.brightness ?? 0, more(can.brightness, 0.65)!) } : {}) };
      if (Object.keys(light).length) await this.lens.applyConstraints({ advanced: [{ exposureMode: "manual", exposureTime: time, ...light } as MediaTrackConstraintSet] }).catch(() => undefined);
      this.slow = rate;
      this.since = now;
      this.state = "trying";
    } catch {
      void this.back();
    }
  }

  /** The camera decides for itself again. */
  async back(): Promise<void> {
    if (!("exposureMode" in this.before) && !Object.keys(this.before).length) return;
    const { exposureMode = "continuous", exposureTime, brightness, iso } = this.before;
    this.before = {};
    if (this.state !== "given up") this.state = "given up";
    await this.lens.applyConstraints({ advanced: [{ exposureMode, ...(exposureMode === "manual" ? { exposureTime, ...(iso !== undefined ? { iso } : {}) } : {}), ...(brightness !== undefined ? { brightness } : {}) } as MediaTrackConstraintSet] }).catch(() => undefined);
  }
}
