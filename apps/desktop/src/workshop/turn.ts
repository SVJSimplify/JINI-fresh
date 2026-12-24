/** Turning a thing: it follows a hand at once, and swings out when it is let go. No drawing in here, so it can be tested. */
const TOP = 1.45;
const LOW = -0.55;
export const follow = (now: number, to: number, speed: number, dt: number) => to + (now - to) * Math.exp(-speed * dt);

export class Turn {
  yaw = 0.6;
  pitch = 0.24;
  yawTo = 0.6;
  pitchTo = 0.24;
  private vy = 0;
  private vp = 0;
  private holds = false;
  private at = -1;

  /** Somebody has it in hand. Then nothing else moves it. */
  hold(on: boolean, t: number): void {
    if (on === this.holds) return;
    this.holds = on;
    // Held still for a moment before letting go: it stays where it is.
    if (on || t - this.at > 0.12) this.vy = this.vp = 0;
    this.at = on ? -1 : this.at;
  }
  get held(): boolean {
    return this.holds;
  }

  by(dx: number, dy: number, t: number): void {
    this.yawTo += dx;
    this.pitchTo = Math.min(TOP, Math.max(LOW, this.pitchTo + dy));
    // How fast it really goes, however often somebody says so.
    const dt = t - this.at;
    if (this.at >= 0 && dt > 0.001) {
      const k = 1 - Math.exp(-dt / 0.05);
      const most = (v: number) => Math.max(-5, Math.min(5, v));
      this.vy += (most(dx / dt) - this.vy) * k;
      this.vp += (most(dy / dt) - this.vp) * k;
    }
    this.at = t;
  }
  stop(): void {
    this.vy = this.vp = 0;
  }
  step(dt: number, moves: boolean): void {
    if (!this.holds) {
      this.yawTo += this.vy * dt;
      this.pitchTo = Math.min(TOP, Math.max(LOW, this.pitchTo + this.vp * dt));
      this.vy = follow(this.vy, 0, 3.4, dt);
      this.vp = follow(this.vp, 0, 5, dt);
    }
    // In the hand only as soft as it takes to hide the steps between two pictures.
    const speed = moves ? (this.holds ? 32 : 9) : 90;
    this.yaw = follow(this.yaw, this.yawTo, speed, dt);
    this.pitch = follow(this.pitch, this.pitchTo, speed, dt);
  }
}
