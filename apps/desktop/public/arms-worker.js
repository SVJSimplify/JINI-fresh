/*
 * Finds shoulders, elbows and wrists, so that Jini knows which hand hangs on which arm, also when they cross.
 * It looks at a few pictures a second, whenever it is done with the last one, and never holds up the hands.
 */
/* global importScripts */
self.exports = {};
importScripts("/hands/vision_bundle.js");
(() => {
const { PoseLandmarker } = self.exports;
let finder;
let last = 0;
let port;
const clock = () => performance.timeOrigin + performance.now();

async function look(picture, at) {
  finder ??= await PoseLandmarker.createFromOptions(
    { wasmLoaderPath: "/hands/vision_wasm_internal.js", wasmBinaryPath: "/hands/vision_wasm_internal.wasm" },
    { baseOptions: { modelAssetPath: "/hands/pose_landmarker.task", delegate: "CPU" }, runningMode: "VIDEO", numPoses: 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 }
  );
  const t = performance.now();
  const p = finder.detectForVideo(picture, (last = Math.max(last + 1, t))).landmarks[0];
  const ms = performance.now() - t;
  const arm = (s, e, w) => ({ shoulder: p[s], elbow: p[e], wrist: p[w], sure: p[w].visibility ?? 0 });
  self.postMessage({ at, ms, arms: p ? [arm(11, 13, 15), arm(12, 14, 16)] : [] });
  // A quarter of one processor at most, and no more than twelve a second.
  setTimeout(() => port.postMessage("next"), Math.max(80 - ms, ms * 3));
}

self.onmessage = ({ data }) => {
  port = data.port;
  port.onmessage = async ({ data: { picture, at } }) => {
    try {
      await look(picture, at);
    } catch (e) {
      // Without it hands are still seen. They are only easier to mix up.
      self.postMessage({ error: String(e?.message ?? e) });
    } finally {
      picture.close();
    }
  };
  port.postMessage("next");
};
})();
