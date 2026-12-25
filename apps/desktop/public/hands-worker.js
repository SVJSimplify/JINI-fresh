/*
 * Finds hands in pictures of the webcam, beside the window and not in it, so neither waits for the other.
 * Google's MediaPipe does the seeing. The files lie next to this one; nothing is fetched from anywhere else.
 */
/* global importScripts */
self.exports = {};
importScripts("/hands/vision_bundle.js");
// Google's file fills this space with short names of its own, so everything here stays in a function.
(() => {
const { HandLandmarker } = self.exports;

let finder;
/** Looks for one hand only. While one hand is up, the other finder would search every picture for a second one, and that takes twice as long. */
let single;
let how = "CPU";
let before = 0;
let searched = 0;
/** So often a second hand is looked for while there is one, in ms. */
const SEARCH = 160;
let last = 0;
let seen = 0;
let ms = 0;
/** Not too strict: a hand in motion is blurred, and one that is lost has to be searched for again. */
const make = (delegate, numHands = 2) =>
  HandLandmarker.createFromOptions(
    { wasmLoaderPath: "/hands/vision_wasm_internal.js", wasmBinaryPath: "/hands/vision_wasm_internal.wasm" },
    { baseOptions: { modelAssetPath: "/hands/hand_landmarker.task", delegate }, runningMode: "VIDEO", numHands, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.35, ...(delegate === "GPU" ? { canvas: new OffscreenCanvas(1, 1) } : {}) }
  );
const find = (f, picture) => f.detectForVideo(picture, (last = Math.max(last + 1, performance.now())));

/** So long the processor may take to look for hands, in ms. Then it is used, and the graphics chip has the model to draw. */
const QUICK = 10;
const timed = (f, picture) => {
  // The first ones are slow anywhere.
  for (let i = 0; i < 2; i++) find(f, picture);
  const t = performance.now();
  for (let i = 0; i < 3; i++) find(f, picture);
  return (performance.now() - t) / 3;
};
const drawnByProcessor = () => {
  const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  return !gl || /swiftshader|basic render|llvmpipe|software/i.test(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "");
};
/** Decided once, before anybody uses their hands: in the middle it would stand still for a moment. */
async function begin(picture) {
  let cpu;
  try {
    cpu = await make("CPU");
  } catch {
    how = "GPU";
    return make("GPU");
  }
  const slow = timed(cpu, picture);
  if (slow < QUICK || drawnByProcessor()) return cpu;
  let gpu;
  try {
    gpu = await make("GPU");
    // It has to be clearly quicker, because it has the drawing to do as well.
    if (timed(gpu, picture) < slow * 0.6) return cpu.close(), (how = "GPU"), gpu;
  } catch {
    /* then the processor it is */
  }
  gpu?.close();
  return cpu;
}

// Clocks of the window and of this worker start at different times, so times are said since 1970.
const clock = () => performance.timeOrigin + performance.now();

async function look(picture, at) {
  if (!finder) {
    finder = await begin(picture);
    single = await make(how, 1).catch(() => undefined);
    if (single) for (let i = 0; i < 2; i++) find(single, picture);
    self.postMessage({ ready: true });
  }
  void share(picture, at).catch(() => undefined);
  const t = performance.now();
  const alone = single && before === 1 && t - searched < SEARCH;
  if (!alone) searched = t;
  const r = find(alone ? single : finder, picture);
  before = r.landmarks.length;
  const took = performance.now() - t;
  // Only pictures with a hand in them say how long it takes, and not the very first.
  if (r.landmarks.length && ++seen > 4) ms += (took - ms) / Math.min(12, seen - 4);
  self.postMessage({ at, ms, gap, hands: r.landmarks.map((points, i) => ({ points, world: r.worldLandmarks[i], side: r.handedness[i]?.[0]?.categoryName ?? "Right" })) });
}

/** Between two pictures of the camera, in ms. */
let gap = 0;
/** The one who looks for arms, and whether it waits for a picture. */
let arms;
let wanted = false;
async function share(picture, at) {
  if (!wanted || !arms) return;
  wanted = false;
  // A camera picture has a copy of its own at no cost. Anything else is copied.
  const copy = "clone" in picture ? picture.clone() : await createImageBitmap(picture);
  arms.postMessage({ picture: copy, at }, [copy]);
}
/** Pictures straight from the camera. While one is looked at, only the newest waits, so nothing piles up. */
async function watch(stream) {
  const reader = stream.getReader();
  let before = 0;
  let quickest = Infinity;
  for (;;) {
    const { value: picture, done } = await reader.read();
    if (done) return;
    try {
      const taken = picture.timestamp / 1000;
      const step = taken - before;
      // Left-out pictures make long steps. The camera's own rhythm is in the short ones.
      if (before && step > 5 && step < 400) gap = !gap || step < gap * 1.5 ? (gap ? gap + (step - gap) * 0.1 : step) : gap + (step - gap) * 0.01;
      before = taken;
      // How long it has waited, against the one that waited least.
      const lag = performance.now() - taken;
      quickest = Math.min(quickest + 0.01, lag);
      await look(picture, clock() - Math.min(200, lag - quickest));
    } finally {
      picture.close();
    }
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.arms) return (arms = data.arms), void (arms.onmessage = () => (wanted = true));
    if (data.stream) return await watch(data.stream);
    await look(data.picture, data.at);
  } catch (e) {
    self.postMessage({ error: String(e?.message ?? e) });
  } finally {
    data?.picture?.close();
  }
};
})();
