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
let last = 0;
let seen = 0;
let ms = 0;
/** Not too strict: a hand in motion is blurred, and one that is lost has to be searched for again. */
const make = (delegate) =>
  HandLandmarker.createFromOptions(
    { wasmLoaderPath: "/hands/vision_wasm_internal.js", wasmBinaryPath: "/hands/vision_wasm_internal.wasm" },
    { baseOptions: { modelAssetPath: "/hands/hand_landmarker.task", delegate }, runningMode: "VIDEO", numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.4, minTrackingConfidence: 0.35, ...(delegate === "GPU" ? { canvas: new OffscreenCanvas(1, 1) } : {}) }
  );
const find = (f, picture) => f.detectForVideo(picture, (last = Math.max(last + 1, performance.now())));

/** Quick enough for sixty pictures a second, and the graphics chip has the model to draw. */
const QUICK = 14;
/** Where the processor is too slow for that, the graphics chip gets a try, once. The better one stays. */
async function tryGraphics(picture) {
  let f;
  try {
    f = await make("GPU");
    // The first few are slow anywhere.
    for (let i = 0; i < 3; i++) find(f, picture);
    const t = performance.now();
    for (let i = 0; i < 4; i++) find(f, picture);
    if ((performance.now() - t) / 4 < ms * 0.8) [finder, f] = [f, finder];
  } catch {
    /* then it stays as it is */
  }
  f?.close();
}

self.onmessage = async ({ data }) => {
  const { picture, at } = data;
  try {
    if (!finder) {
      finder = await make("CPU").catch(() => make("GPU"));
      self.postMessage({ ready: true });
    }
    const t = performance.now();
    const r = find(finder, picture);
    const took = performance.now() - t;
    self.postMessage({ at, hands: r.landmarks.map((points, i) => ({ points, world: r.worldLandmarks[i], side: r.handedness[i]?.[0]?.categoryName ?? "Right" })) });
    // Only pictures with a hand in them say how long it takes, and not the very first.
    if (r.landmarks.length && ++seen > 4) ms += (took - ms) / Math.min(12, seen - 4);
    if (seen === 24 && ms > QUICK) await tryGraphics(picture);
  } catch (e) {
    self.postMessage({ error: String(e?.message ?? e) });
  } finally {
    picture.close();
  }
};
})();
