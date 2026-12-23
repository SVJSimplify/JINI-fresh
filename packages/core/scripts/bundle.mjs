import { build } from 'esbuild';

await build({
  entryPoints: ['src/bin.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'dist-bundle/jini-core.mjs',
  external: ['bufferutil', 'utf-8-validate'],
  banner: { js: "import { createRequire as __jiniCreateRequire } from 'node:module';\nconst require = __jiniCreateRequire(import.meta.url);" },
  logLevel: 'info'
});

// Speech runs in a process of its own. The engine itself is a native module and lies next to it.
await build({ entryPoints: ['src/speech/worker.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: 'dist-bundle/speech-worker.mjs', external: ['sherpa-onnx-node'], logLevel: 'info' });
