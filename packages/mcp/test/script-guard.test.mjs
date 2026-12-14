// MCP 스크립트 도구의 경로 제한 시험 (docs/RULES.md 7번, #201).
// 도구 인자는 화면·문서에 심어진 지시로 채워질 수 있어 scripts 폴더(실행이면 프로젝트 폴더) 밖은 읽지도 쓰지도 않는다 — scenario.ts 의 guardPath
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start } from './harness.mjs';

const OUTSIDE = /스크립트 폴더\(.*\) 밖의 경로는 쓸 수 없습니다/;
const yaml = (name) => `name: ${name}\napp: com.example.app\nsteps:\n  - key: back\n`;

let s, root, outside, work, home, scripts;
before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'droidlens-script-guard-')));
  outside = join(root, 'outside');
  // 서버 cwd: 프로젝트 폴더로 보이지 않는 곳(.git 없음, 홈 밖)이라 실행해도 허용 폴더는 scripts 하나다
  work = join(root, 'work');
  mkdirSync(outside, { recursive: true });
  mkdirSync(work, { recursive: true });
  writeFileSync(join(outside, 'evil.yaml'), yaml('evil'));

  s = await start({}, { cwd: work });
  // 가짜 기기를 허용된 상태로 (script_run·suite_run 이 기기를 먼저 찾는다)
  await s.call('view_hierarchy');
  s.setFile('mode.txt', '');
  assert.equal((await s.call('view_hierarchy')).isError, false);

  home = join(realpathSync(s.dir), 'home');
  scripts = join(home, 'scripts');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(home, 'evil.yaml'), yaml('home-evil'));
  // scripts 안의 링크가 밖을 가리키는 경우: 파일 링크·폴더 링크·대상이 없는 링크
  symlinkSync(join(outside, 'evil.yaml'), join(scripts, 'link.yaml'));
  symlinkSync(outside, join(scripts, 'linkdir'));
  symlinkSync(join(outside, 'none.yaml'), join(scripts, 'dangling.yaml'));
});

after(async () => {
  await s?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('scripts 폴더 안은 이름·경로로 쓰고 읽는다', async () => {
  const w = await s.call('script_write', { yaml: yaml('ok'), name: 'ok' });
  assert.equal(w.isError, false, w.text);
  assert.equal((await s.call('script_read', { script: 'ok' })).isError, false);
  const abs = await s.call('script_read', { script: join(scripts, 'ok.yaml') });
  assert.equal(abs.isError, false, abs.text);
});

test('scripts 폴더 밖 절대 경로는 읽지도 쓰지도 실행하지도 않는다', async () => {
  const r = await s.call('script_read', { script: join(outside, 'evil.yaml') });
  assert.equal(r.isError, true);
  assert.match(r.text, OUTSIDE);
  assert.ok(!r.text.includes('steps:'), '밖 파일 내용이 응답에 나오지 않는다');

  const w = await s.call('script_write', { yaml: yaml('x'), name: join(outside, 'new.yaml') });
  assert.match(w.text, OUTSIDE);
  assert.equal(existsSync(join(outside, 'new.yaml')), false);

  assert.match((await s.call('script_run', { script: join(outside, 'evil.yaml') })).text, OUTSIDE);
  assert.match((await s.call('suite_run', { path: outside })).text, OUTSIDE);
});

test('.. 로 scripts 폴더를 빠져나가는 경로는 거부한다', async () => {
  for (const script of ['../evil.yaml', 'sub/../../evil.yaml', `${scripts}/../evil.yaml`]) {
    const r = await s.call('script_read', { script });
    assert.match(r.text, OUTSIDE, script);
  }
  const w = await s.call('script_write', { yaml: yaml('x'), name: '../../escape.yaml' });
  assert.match(w.text, OUTSIDE);
  assert.equal(existsSync(join(realpathSync(s.dir), 'escape.yaml')), false);
  assert.match((await s.call('script_run', { script: '../evil.yaml' })).text, OUTSIDE);
});

test('scripts 안의 심볼릭 링크로 밖을 가리키면 거부한다', async () => {
  assert.match((await s.call('script_read', { script: 'link' })).text, OUTSIDE, '파일 링크(이름)');
  assert.match((await s.call('script_read', { script: 'linkdir/evil.yaml' })).text, OUTSIDE, '폴더 링크');
  assert.match((await s.call('script_run', { script: 'link' })).text, OUTSIDE, '파일 링크 실행');

  const w = await s.call('script_write', { yaml: yaml('overwrite'), name: 'link' });
  assert.match(w.text, OUTSIDE);
  assert.equal(readFileSync(join(outside, 'evil.yaml'), 'utf8'), yaml('evil'), '링크 너머 파일을 덮어쓰지 않는다');

  const nw = await s.call('script_write', { yaml: yaml('x'), name: 'linkdir/new.yaml' });
  assert.match(nw.text, OUTSIDE, '아직 없는 파일은 부모 폴더 링크를 따라가 본다');
  assert.equal(existsSync(join(outside, 'new.yaml')), false);
});

test('대상이 없는 심볼릭 링크에는 쓰지 않는다', async () => {
  const w = await s.call('script_write', { yaml: yaml('x'), name: 'dangling' });
  assert.equal(w.isError, true);
  assert.match(w.text, /대상이 없는 심볼릭 링크라 쓸 수 없습니다/);
  assert.equal(existsSync(join(outside, 'none.yaml')), false);
});

test('suite_run 은 폴더 안 스크립트가 밖을 가리키는 링크면 실행하지 않는다', async () => {
  // 대상이 없는 링크(dangling.yaml)가 없는 하위 폴더로 본다
  mkdirSync(join(scripts, 'suite'), { recursive: true });
  writeFileSync(join(scripts, 'suite', 'a.yaml'), yaml('a'));
  symlinkSync(join(outside, 'evil.yaml'), join(scripts, 'suite', 'b.yaml'));
  const r = await s.call('suite_run', { path: 'suite' });
  assert.equal(r.isError, true);
  assert.match(r.text, /스크립트 폴더 밖을 가리키는 파일이 있어 실행하지 않습니다/);
});
