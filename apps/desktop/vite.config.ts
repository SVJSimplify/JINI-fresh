import { copyFileSync, createReadStream, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** The files that see hands (Google's MediaPipe) are fetched by address, so they lie beside the page: /hands/. */
function hands(): Plugin {
  const lib = dirname(createRequire(import.meta.url).resolve("@mediapipe/tasks-vision"));
  const files: Record<string, string> = {
    // Ending in .js, because the window only runs as a script what is served as one.
    "vision_bundle.js": join(lib, "vision_bundle.cjs"),
    "vision_wasm_internal.js": join(lib, "wasm/vision_wasm_internal.js"),
    "vision_wasm_internal.wasm": join(lib, "wasm/vision_wasm_internal.wasm"),
    "pose_landmarker.task": join(import.meta.dirname, "models/pose_landmarker.task"),
    "hand_landmarker.task": join(import.meta.dirname, "models/hand_landmarker.task")
  };
  let out = "dist";
  return {
    name: "jini-hands",
    configResolved: (c) => void (out = c.build.outDir),
    configureServer: (s) =>
      void s.middlewares.use("/hands", (q, r, next) => {
        const f = files[(q.url ?? "").split("?")[0]!.slice(1)];
        if (!f) return next();
        r.setHeader("content-type", /\.c?js$/.test(f) ? "text/javascript" : f.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        createReadStream(f).pipe(r);
      }),
    closeBundle() {
      mkdirSync(join(out, "hands"), { recursive: true });
      for (const [name, from] of Object.entries(files)) copyFileSync(from, join(out, "hands", name));
    }
  };
}

export default defineConfig({
  plugins: [react(), hands()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2021", chunkSizeWarningLimit: 4000 }
});
