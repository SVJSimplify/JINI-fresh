import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** The files that see hands (Google's MediaPipe) are fetched by address, so they lie beside the page: /hands/. */
function hands(): Plugin {
  const from = dirname(createRequire(import.meta.url).resolve("@mediapipe/hands/package.json"));
  const wanted = readdirSync(from).filter((f) => /\.(js|wasm|data|tflite|binarypb)$/.test(f));
  let out = "dist";
  return {
    name: "jini-hands",
    configResolved: (c) => void (out = c.build.outDir),
    configureServer: (s) =>
      void s.middlewares.use("/hands", (q, r, next) => {
        const f = join(from, (q.url ?? "").split("?")[0]!.replace(/[^\w.]/g, ""));
        if (!wanted.some((w) => f.endsWith(w)) || !existsSync(f)) return next();
        r.setHeader("content-type", f.endsWith(".js") ? "text/javascript" : f.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        createReadStream(f).pipe(r);
      }),
    closeBundle() {
      mkdirSync(join(out, "hands"), { recursive: true });
      for (const f of wanted) copyFileSync(join(from, f), join(out, "hands", f));
    }
  };
}

export default defineConfig({
  plugins: [react(), hands()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2021", chunkSizeWarningLimit: 4000 }
});
