// sidecar 번들: core 까지 한 파일(esm)로. electron 은 대역으로 바꾼다
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
await build({
  entryPoints: [here + 'main.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node22',
  outfile: here + '../dist-sidecar/sidecar.mjs', alias: { electron: here + 'electron-shim.ts' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info', minify: true,
});
