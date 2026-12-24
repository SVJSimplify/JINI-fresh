import { Gestures, type Doing, type HandView, type Hands3D, type SeenHand } from "./gestures";

/**
 * Watches hands through the webcam. The pictures are looked at on this PC and forgotten: none is saved, and none
 * is sent. A worker finds the hands (public/hands-worker.js), so the window goes on drawing meanwhile.
 */
const why = (e: unknown): string => {
  const n = (e as { name?: string })?.name;
  if (n === "NotAllowedError") return "Jini may not use the camera. In Windows: Settings, Privacy & security, Camera, and switch on desktop apps.";
  if (n === "NotFoundError" || n === "OverconstrainedError") return "No camera was found. Plug one in and try again.";
  if (n === "NotReadableError") return "Another program is using the camera. Close it there and try again.";
  return e instanceof Error ? e.message : "The camera did not start.";
};

export interface Seeing {
  hands: HandView[];
  doing: Doing;
  /** Pictures a second in which hands were looked for, and how old a picture is when its hands are known, in ms. */
  rate: number;
  late: number;
  /** The camera gives few pictures although this window keeps up well. Webcams do that in the dark. */
  dim: boolean;
}
export interface Watching {
  stream: MediaStream;
  stop(): void;
}
type Answer = { ready?: boolean; error?: string; at?: number; hands?: SeenHand[] };

/** Starts watching. Says what the hands do with every picture. */
export async function watchHands(to: Hands3D, tell: (s: Seeing) => void, gone: (why: string) => void): Promise<Watching> {
  let stream: MediaStream;
  try {
    // Small and quick is better here than large and sharp.
    const want = (frameRate: MediaTrackConstraints["frameRate"]) => navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate, facingMode: "user" } });
    // Asked for thirty at least, many webcams take each picture more briefly, so quick hands blur less.
    stream = await want({ min: 30, ideal: 60 }).catch((e: Error) => (e.name === "OverconstrainedError" ? want({ ideal: 60 }) : Promise.reject(e)));
  } catch (e) {
    throw new Error(why(e));
  }
  const end = () => stream.getTracks().forEach((t) => t.stop());
  const video = document.createElement("video");
  const worker = new Worker("/hands-worker.js");
  try {
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    const g = new Gestures(to, (video.videoWidth || 4) / (video.videoHeight || 3));
    let live = true;
    let busy = false;
    let waits = false;
    let looked = 0;
    let gap = 33;
    let late = 0;
    let shotGap = 33;
    let shotAt = 0;
    let drawGap = 16;
    let drawn = 0;
    let dim = false;
    const beat = (now: number) => {
      if (!live) return;
      if (drawn) drawGap += (Math.min(500, now - drawn) - drawGap) * 0.05;
      drawn = now;
      requestAnimationFrame(beat);
    };

    const stop = () => {
      if (!live) return;
      live = false;
      g.rest();
      worker.terminate();
      end();
      video.srcObject = null;
    };
    const look = async () => {
      if (!live) return;
      // Only ever the newest picture: one that had to queue would show where the hand was.
      if (busy) return void (waits = true);
      busy = true;
      waits = false;
      try {
        const picture = await createImageBitmap(video);
        if (live) worker.postMessage({ picture, at: performance.now() }, [picture]);
        else picture.close();
      } catch {
        busy = false;
      }
    };
    const next = () => {
      if (!live) return;
      video.requestVideoFrameCallback((now) => {
        if (shotAt) shotGap += (Math.min(500, now - shotAt) - shotGap) * 0.1;
        shotAt = now;
        next();
        if (!document.hidden) void look();
      });
    };
    await new Promise<void>((ok, no) => {
      const slow = window.setTimeout(() => no(new Error("The part of Jini that sees hands did not start. Try again.")), 45000);
      worker.onerror = () => no(new Error("The part of Jini that sees hands is missing. Installing Jini again brings it back."));
      worker.onmessage = ({ data }: MessageEvent<Answer>) => {
        if (data.error) {
          no(new Error(data.error));
          if (live && looked) (stop(), gone("The camera picture could not be read."));
          return;
        }
        if (data.ready) {
          window.clearTimeout(slow);
          return ok();
        }
        busy = false;
        if (!live) return;
        const now = performance.now();
        if (looked) gap += (Math.min(500, now - looked) - gap) * 0.1;
        looked = now;
        const old = now - data.at!;
        late += (old - late) * 0.1;
        // A webcam's own picture is about one picture old when it arrives.
        dim = shotGap > (dim ? 42 : 56) && drawGap < 22;
        tell({ ...g.see(data.hands ?? [], data.at! / 1000, (old + Math.min(33, shotGap)) / 1000), rate: 1000 / gap, late, dim });
        if (waits) void look();
      };
      next();
      requestAnimationFrame(beat);
    });
    // Pulled out, or taken by another program.
    stream.getVideoTracks()[0]?.addEventListener("ended", () => live && (stop(), gone("The camera went away.")));
    return { stream, stop };
  } catch (e) {
    worker.terminate();
    end();
    throw new Error(why(e));
  }
}

const BONES = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
/** Between two pictures of the camera the drawn hands glide, so they look as smooth as the model. */
export class HandLight {
  private want: HandView[] = [];
  private shown: HandView[] = [];
  private raf = 0;
  private last = 0;
  colour = "#5fe37a";
  constructor(private readonly on: () => HTMLCanvasElement | null) {}
  put(hands: HandView[]): void {
    this.want = hands;
    if (!this.raf) this.raf = requestAnimationFrame((t) => this.step(t));
  }
  private step(t: number): void {
    const c = this.on();
    const k = 1 - Math.exp(-Math.min(0.1, (t - (this.last || t - 16)) / 1000) * 38);
    this.last = t;
    this.shown = this.want.map((w) => {
      const s = this.shown.find((x) => x.id === w.id);
      if (!s) return w;
      const go = (a: number, b: number) => a + (b - a) * k;
      return { ...w, x: go(s.x, w.x), y: go(s.y, w.y), pinch: go(s.pinch, w.pinch), points: w.points.map((p, i) => ({ x: go(s.points[i]!.x, p.x), y: go(s.points[i]!.y, p.y) })) };
    });
    if (c) drawHands(c, this.shown, this.colour);
    this.raf = this.want.length ? requestAnimationFrame((n) => this.step(n)) : 0;
  }
  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.want = this.shown = [];
    const c = this.on();
    if (c) drawHands(c, [], this.colour);
  }
}

/** Hands as light over the model, so one sees where they are. */
function drawHands(c: HTMLCanvasElement, hands: HandView[], colour: string): void {
  const px = Math.min(2, window.devicePixelRatio || 1);
  const [w, h] = [c.clientWidth, c.clientHeight];
  if (c.width !== Math.round(w * px)) c.width = Math.round(w * px);
  if (c.height !== Math.round(h * px)) c.height = Math.round(h * px);
  const g = c.getContext("2d");
  if (!g) return;
  g.setTransform(px, 0, 0, px, 0, 0);
  g.clearRect(0, 0, w, h);
  g.lineCap = g.lineJoin = "round";
  g.strokeStyle = g.fillStyle = colour;
  for (const m of hands) {
    const at = (i: number): [number, number] => [m.points[i]!.x * w, m.points[i]!.y * h];
    for (const [width, alpha] of [[13, 0.05], [7, 0.1], [1.6, 0.8]] as const) {
      g.lineWidth = width;
      g.globalAlpha = alpha;
      for (const b of BONES) {
        g.beginPath();
        b.forEach((i, k) => (k ? g.lineTo(...at(i)) : g.moveTo(...at(i))));
        g.stroke();
      }
    }
    g.globalAlpha = 0.95;
    for (let i = 0; i < 21; i++) {
      g.beginPath();
      g.arc(...at(i), i % 4 === 0 && i ? 3.6 : 2, 0, Math.PI * 2);
      g.fill();
    }
    // The ring closes with the fingers. Full means: got it.
    const r = 26 - m.pinch * 15;
    g.lineWidth = m.held ? 3 : 1.5;
    g.beginPath();
    g.arc(m.x * w, m.y * h, r, 0, Math.PI * 2);
    g.stroke();
    if (m.held) {
      g.globalAlpha = 0.3;
      g.fill();
    }
  }
  g.globalAlpha = 1;
}
