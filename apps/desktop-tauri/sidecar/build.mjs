// sidecar 번들: 데스크톱 main 처리기와 core 까지 한 파일(esm)로 묶는다 (#190)
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
await build({
  entryPoints: [here + 'main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: here + '../dist-sidecar/sidecar.mjs',
  // electron 이 번들에 들어오면 실패해야 한다(처리기는 Host 만 쓴다, docs/RULES.md 13번)
  external: [],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
  minify: true,
  legalComments: 'none',
});
