import { Shutter } from "./shutter";
import { Gestures, type Arm, type Doing, type Extra, type HandView, type Hands3D, type SeenHand } from "./gestures";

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
  speed: Speed;
}
/** How well it runs on this PC, step by step. */
export interface Speed {
  /** Pictures a second: that the camera gives, in which hands were looked for, and that the window draws. */
  camera: number;
  found: number;
  drawn: number;
  /** To find the hands in one picture, in ms. */
  finding: number;
  /** From the camera to the model, in ms. */
  behind: number;
}
export interface Watching {
  stream: MediaStream;
  /** Which of the extra movements count. */
  extras(on: readonly Extra[]): void;
  stop(): void;
}
type Answer = { ready?: boolean; error?: string; at?: number; ms?: number; gap?: number; hands?: SeenHand[] };
/** Chromium has it, and Windows' WebView is Chromium. TypeScript does not know it yet. */
type Processor = new (o: { track: MediaStreamTrack; maxBufferSize?: number }) => { readable: ReadableStream };

const clock = () => performance.timeOrigin + performance.now();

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
  const shutter = new Shutter(stream.getVideoTracks()[0]!);
  // Given back before the camera is let go, or it would keep the short shutter for the next program.
  const end = () => void shutter.back().finally(() => stream.getTracks().forEach((t) => t.stop()));
  const video = document.createElement("video");
  const worker = new Worker("/hands-worker.js");
  const arms = new Worker("/arms-worker.js");
  try {
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    const g = new Gestures(to, (video.videoWidth || 4) / (video.videoHeight || 3));
    let live = true;
    let looked = 0;
    let gap = 33;
    let behind = 60;
    let drawGap = 16;
    let drawn = 0;
    let stopStream = () => undefined as void;

    const stop = () => {
      if (!live) return;
      live = false;
      g.rest();
      worker.terminate();
      arms.terminate();
      stopStream();
      end();
      video.srcObject = null;
    };
    const beat = (now: number) => {
      if (!live) return;
      if (drawn) drawGap += (Math.min(500, now - drawn) - drawGap) * 0.05;
      drawn = now;
      requestAnimationFrame(beat);
    };
    await new Promise<void>((ok, no) => {
      const slow = window.setTimeout(() => no(new Error("The part of Jini that sees hands did not start. Try again.")), 45000);
      worker.onerror = () => no(new Error("The part of Jini that sees hands is missing. Installing Jini again brings it back."));
      let next = () => undefined as void;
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
        if (!live) return;
        const now = clock();
        if (looked) gap += (Math.min(500, now - looked) - gap) * 0.1;
        looked = now;
        const shot = data.gap || gap;
        // A webcam's own picture is about one picture old when it arrives.
        const old = now - data.at! + Math.min(33, shot);
        behind += (old - behind) * 0.1;
        shutter.see(1000 / shot, now);
        to.rhythm?.(shot / 1000);
        tell({ ...g.see(data.hands ?? [], data.at! / 1000, old / 1000), speed: { camera: 1000 / shot, found: 1000 / gap, drawn: 1000 / drawGap, finding: data.ms ?? 0, behind: behind + drawGap } });
        next();
      };
      requestAnimationFrame(beat);
      // Whoever sees the arms gets its pictures from whoever sees the hands. Without it, everything else still works.
      const line = new MessageChannel();
      worker.postMessage({ arms: line.port1 }, [line.port1]);
      arms.postMessage({ port: line.port2 }, [line.port2]);
      arms.onmessage = ({ data }: MessageEvent<{ at?: number; arms?: Arm[]; error?: string }>) => {
        if (data.error) console.warn(`Arms are not seen: ${data.error}`);
        else if (live && data.arms) g.limbs(data.arms, data.at! / 1000);
      };
      const Direct = (window as { MediaStreamTrackProcessor?: Processor }).MediaStreamTrackProcessor;
      if (Direct) {
        // Straight from the camera to the worker. Through the window, pictures would come only as often as it can draw.
        const own = stream.getVideoTracks()[0]!.clone();
        stopStream = () => own.stop();
        const { readable } = new Direct({ track: own, maxBufferSize: 1 });
        worker.postMessage({ stream: readable }, [readable as unknown as Transferable]);
      } else {
        next = () =>
          void video.requestVideoFrameCallback(() => {
            const at = clock();
            void createImageBitmap(video).then((picture) => (live ? worker.postMessage({ picture, at }, [picture]) : picture.close()), () => next());
          });
        next();
      }
    });
    // Pulled out, or taken by another program.
    stream.getVideoTracks()[0]?.addEventListener("ended", () => live && (stop(), gone("The camera went away.")));
    return { stream, stop, extras: (on) => void (g.extra = new Set(on)) };
  } catch (e) {
    worker.terminate();
    arms.terminate();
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
      return { ...w, x: go(s.x, w.x), y: go(s.y, w.y), pinch: go(s.pinch, w.pinch), points: w.points.map((p, i) => ({ x: go(s.points[i]!.x, p.x), y: go(s.points[i]!.y, p.y) })), arm: w.arm?.map((p, i) => (s.arm?.[i] ? { x: go(s.arm[i]!.x, p.x), y: go(s.arm[i]!.y, p.y) } : p)) };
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
    // One that the camera does not see right now is fainter.
    const dim = m.guess ? 0.4 : 1;
    if (m.arm) {
      for (const [width, alpha] of [[16, 0.035], [2, 0.32]] as const) {
        g.lineWidth = width;
        g.globalAlpha = alpha * dim;
        g.beginPath();
        m.arm.forEach((p, i) => (i ? g.lineTo(p.x * w, p.y * h) : g.moveTo(p.x * w, p.y * h)));
        g.stroke();
      }
      g.globalAlpha = 0.6 * dim;
      g.beginPath();
      g.arc(m.arm[1]!.x * w, m.arm[1]!.y * h, 5, 0, Math.PI * 2);
      g.fill();
    }
    for (const [width, alpha] of [[13, 0.05], [7, 0.1], [1.6, 0.8]] as const) {
      g.lineWidth = width;
      g.globalAlpha = alpha * dim;
      for (const b of BONES) {
        g.beginPath();
        b.forEach((i, k) => (k ? g.lineTo(...at(i)) : g.moveTo(...at(i))));
        g.stroke();
      }
    }
    g.globalAlpha = 0.95 * dim;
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
