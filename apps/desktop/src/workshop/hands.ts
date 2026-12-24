import { Gestures, type Doing, type HandView, type Hands3D, type SeenHand } from "./gestures";

/**
 * Watches hands through the webcam. The pictures are looked at in this window and forgotten: none is saved,
 * and none leaves this PC. The model that finds hands is Google's MediaPipe and comes with Jini.
 */
interface Finder {
  setOptions(o: Record<string, unknown>): void;
  onResults(f: (r: { multiHandLandmarks?: SeenHand["points"][]; multiHandedness?: { label: "Left" | "Right" }[] }) => void): void;
  initialize(): Promise<void>;
  send(i: { image: HTMLVideoElement | HTMLCanvasElement }): Promise<void>;
  close(): Promise<void>;
}
declare global {
  interface Window {
    Hands?: new (o: { locateFile: (f: string) => string }) => Finder;
  }
}

let script: Promise<void> | undefined;
/** It is an old-fashioned script, not a module, so it is fetched only when somebody wants to use their hands. */
const load = () =>
  (script ??= new Promise<void>((ok, no) => {
    const s = document.createElement("script");
    s.src = "/hands/hands.js";
    s.onload = () => ok();
    s.onerror = () => ((script = undefined), no(new Error("The part of Jini that sees hands is missing. Installing Jini again brings it back.")));
    document.head.append(s);
  }));

const why = (e: unknown): string => {
  const n = (e as { name?: string })?.name;
  if (n === "NotAllowedError") return "Jini may not use the camera. In Windows: Settings, Privacy & security, Camera, and switch on desktop apps.";
  if (n === "NotFoundError" || n === "OverconstrainedError") return "No camera was found. Plug one in and try again.";
  if (n === "NotReadableError") return "Another program is using the camera. Close it there and try again.";
  return e instanceof Error ? e.message : "The camera did not start.";
};

export interface Watching {
  stream: MediaStream;
  stop(): void;
}

/** Starts watching. Says what the hands do with every picture. */
export async function watchHands(to: Hands3D, tell: (s: { hands: HandView[]; doing: Doing }) => void, gone: (why: string) => void): Promise<Watching> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: "user" } });
  } catch (e) {
    throw new Error(why(e));
  }
  let finder: Finder | undefined;
  const end = () => stream.getTracks().forEach((t) => t.stop());
  try {
    await load();
    finder = new window.Hands!({ locateFile: (f) => `/hands/${f}` });
    finder.setOptions({ maxNumHands: 2, modelComplexity: 1, minDetectionConfidence: 0.6, minTrackingConfidence: 0.55, selfieMode: false });
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    const g = new Gestures(to, (video.videoWidth || 4) / (video.videoHeight || 3));
    let live = true;
    let raf = 0;
    let busy = false;
    let seen = -1;
    let cost = 0;
    let next = 0;
    finder.onResults((r) => {
      if (live) tell(g.see((r.multiHandLandmarks ?? []).map((points, i) => ({ points, side: r.multiHandedness?.[i]?.label ?? (i ? "Left" : "Right") })), performance.now() / 1000));
    });
    await finder.initialize();
    const stop = () => {
      if (!live) return;
      live = false;
      cancelAnimationFrame(raf);
      g.rest();
      end();
      video.srcObject = null;
      void finder?.close().catch(() => undefined);
    };
    const look = () => {
      if (!live) return;
      raf = requestAnimationFrame(look);
      const now = performance.now();
      if (busy || document.hidden || video.currentTime === seen || now < next) return;
      busy = true;
      seen = video.currentTime;
      finder!
        .send({ image: video })
        .then(() => {
          // On a slow PC the model has to go on turning smoothly, so hands get at most half of the time.
          cost = cost * 0.8 + (performance.now() - now) * 0.2;
          next = performance.now() + Math.min(120, cost * 0.7);
        })
        .catch(() => (stop(), gone("The camera picture could not be read.")))
        .finally(() => (busy = false));
    };
    // Pulled out, or taken by another program.
    stream.getVideoTracks()[0]?.addEventListener("ended", () => live && (stop(), gone("The camera went away.")));
    look();
    return { stream, stop };
  } catch (e) {
    end();
    void finder?.close().catch(() => undefined);
    throw new Error(why(e));
  }
}

const BONES = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
/** Hands as light over the model, so one sees where they are. */
export function drawHands(c: HTMLCanvasElement, hands: HandView[], colour: string): void {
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
    g.shadowColor = colour;
    g.shadowBlur = 14;
    for (const [width, alpha] of [[7, 0.12], [1.6, 0.75]] as const) {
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
  g.shadowBlur = 0;
}
