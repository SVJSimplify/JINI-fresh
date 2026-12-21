import { build } from 'esbuild';

await build({
  entryPoints: ['src/bin.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'dist-bundle/jini-core.mjs',
  external: ['bufferutil', 'utf-8-validate', 'sherpa-onnx-node'],
  banner: { js: "import { createRequire as __jiniCreateRequire } from 'node:module';\nconst require = __jiniCreateRequire(import.meta.url);" },
  logLevel: 'info'
});
