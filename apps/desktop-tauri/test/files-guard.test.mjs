// 데스크톱 main 파일 IPC 의 경로 제한 시험 (docs/RULES.md 1번, #201).
// apps/desktop 에는 시험 도구가 없어 같은 node --test 로 돈다. sidecar 도 이 처리기(ipc/files.ts)를 그대로 묶는다
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const main = here + '../../desktop/src/main/';
const OUTSIDE = /DroidLens 데이터 폴더 밖의 경로는 열 수 없습니다/;

let root, home, outside;
/** 채널 이름 → 처리기 */
const handlers = {};
/** Host 가 받은 경로 (insideHome 을 지난 값) */
const shown = [];
const opened = [];

before(async () => {
  // register 와 setHost 가 같은 host 모듈을 쓰도록 한 번에 묶는다
  await build({
    stdin: { contents: `export { register } from './ipc/files.ts'; export { setHost } from './host.ts';`, resolveDir: main, loader: 'ts', sourcefile: 'files-guard-entry.ts' },
    bundle: true, platform: 'node', format: 'esm', outfile: here + '../dist-test/files-guard.js', logLevel: 'silent',
    // core 가 묶어 오는 CommonJS 모듈(pngjs 등)의 require 를 살린다 (sidecar/build.mjs 와 같은 방법)
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  const M = await import(here + '../dist-test/files-guard.js');

  root = realpathSync(mkdtempSync(join(tmpdir(), 'droidlens-files-guard-')));
  home = join(root, 'home');
  outside = join(root, 'outside');
  mkdirSync(join(home, 'scenarios', 'r1'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  // 데이터 폴더와 이름 앞부분이 같은 옆 폴더 (startsWith 만으로 비교하면 뚫린다)
  mkdirSync(home + '-evil', { recursive: true });
  writeFileSync(join(home, 'scenarios', 'r1', 'report.html'), '<!doctype html>');
  writeFileSync(join(outside, 'secret.html'), '<!doctype html>');
  writeFileSync(join(home + '-evil', 'x.html'), '<!doctype html>');
  // 데이터 폴더 안의 링크가 밖을 가리키는 경우: 파일 링크·폴더 링크
  symlinkSync(join(outside, 'secret.html'), join(home, 'link.html'));
  symlinkSync(outside, join(home, 'linkdir'));
  process.env.DROIDLENS_HOME = home;

  M.setHost({
    showItemInFolder: async (p) => void shown.push(p),
    openPath: async (p) => (opened.push(p), ''),
  });
  M.register((ch, fn) => (handlers[ch] = fn));
});

after(() => {
  delete process.env.DROIDLENS_HOME;
  if (root) rmSync(root, { recursive: true, force: true });
});

test('데이터 폴더 안의 파일과 데이터 폴더 자체는 연다', async () => {
  const f = join(home, 'scenarios', 'r1', 'report.html');
  await handlers.reveal(f);
  await handlers.openPath(f);
  await handlers.openPath(home);
  assert.deepEqual(shown, [f]);
  assert.deepEqual(opened, [f, home]);
});

test('홈 밖 절대 경로는 거부한다', async () => {
  const before = [shown.length, opened.length];
  await assert.rejects(handlers.reveal(join(outside, 'secret.html')), OUTSIDE);
  await assert.rejects(handlers.openPath(join(outside, 'secret.html')), OUTSIDE);
  await assert.rejects(handlers.reveal(root), OUTSIDE, '데이터 폴더를 품은 폴더도 밖이다');
  assert.deepEqual([shown.length, opened.length], before, 'Host 까지 가지 않는다');
});

test('.. 로 데이터 폴더를 빠져나가는 경로는 거부한다', async () => {
  await assert.rejects(handlers.openPath(join(home, '..', 'outside', 'secret.html')), OUTSIDE);
  await assert.rejects(handlers.openPath(`${home}/scenarios/../../outside/secret.html`), OUTSIDE, '정규화 전 문자열로 이어 붙인 경로');
  await assert.rejects(handlers.reveal(`${home}/..`), OUTSIDE);
});

test('이름 앞부분만 같은 옆 폴더는 거부한다', async () => {
  await assert.rejects(handlers.openPath(join(home + '-evil', 'x.html')), OUTSIDE);
});

test('데이터 폴더 안의 심볼릭 링크로 밖을 가리키면 거부한다', async () => {
  await assert.rejects(handlers.openPath(join(home, 'link.html')), OUTSIDE, '파일 링크');
  await assert.rejects(handlers.openPath(join(home, 'linkdir', 'secret.html')), OUTSIDE, '폴더 링크');
  await assert.rejects(handlers.reveal(join(home, 'linkdir')), OUTSIDE, '링크 자체');
});

test('리포트 이미지·기준 이미지 처리기도 밖 폴더를 읽지 않는다', async () => {
  writeFileSync(join(outside, 'step-001.png'), 'x');
  writeFileSync(join(outside, 'step-001-actual.png'), 'x');
  await assert.rejects(handlers.scenarioImage(outside, 'step-001.png'), OUTSIDE);
  await assert.rejects(handlers.scenarioImage(join(home, 'linkdir'), 'step-001.png'), OUTSIDE, '링크 폴더');
  await assert.rejects(handlers.baselineAccept(join(home, '..', 'outside'), 'step-001-actual.png', 'com.example', 'b'), OUTSIDE);
});
