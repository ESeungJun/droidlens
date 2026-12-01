// 결제 창 입력 관문이 방금 읽은 화면을 다시 덤프하지 않는다 (#178).
// 오래된 화면은 쓰지 않고 다시 읽는다. 포커스 창(dumpsys window)은 나이와 상관없이 늘 입력 직전에 본다
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const home = mkdtempSync(join(import.meta.dirname, '.test-home-'));
process.env.DROIDLENS_HOME = home;
process.env.DROIDLENS_AGENT = '0';
after(() => rmSync(home, { recursive: true, force: true }));

const qa = await import('../dist/qa/index.js');
const h = await import('../dist/hierarchy.js');
const { runScript, parseScript } = await import('../dist/script.js');
const { fakeDevice } = await import('./fake-device.mjs');

const PKG = 'com.example.gate';
const appDef = {
  pkg: PKG,
  launch: 'home',
  screens: {
    home: { activity: `${PKG}.HomeActivity`, buttons: [{ id: 'buy', text: 'Buy', bounds: [0, 100, 1080, 190], go: 'pay' }, { id: 'name', text: 'Name', cls: 'android.widget.EditText', bounds: [0, 300, 1080, 390] }] },
    pay: { pkg: 'com.android.vending', activity: 'com.android.vending.billing.Activity', buttons: [{ id: 'ok', text: '구매', bounds: [0, 100, 1080, 190] }] },
  },
};
const dumps = (f) => f.commands().filter((c) => c.startsWith('uiautomator dump')).length;
const focus = (f) => f.commands().filter((c) => c.startsWith('dumpsys window') && !c.startsWith('dumpsys window displays')).length;
const guarded = (f) => {
  f.dev.inputGuard = qa.externalInputGuard(f.dev, async () => ({}));
  return f;
};

test('freshRoot: 1.5초 안에 읽은 화면만 쓰고, 오래됐거나 시각이 미래면 다시 읽게 한다', () => {
  const root = { children: [] };
  const now = 1_000_000;
  assert.equal(qa.freshRoot({ root, capturedAt: now - 100 }, now), root);
  assert.equal(qa.freshRoot({ root, capturedAt: now - qa.FRESH_SCREEN_MS }, now), root);
  assert.equal(qa.freshRoot({ root, capturedAt: now - qa.FRESH_SCREEN_MS - 1 }, now), undefined);
  assert.equal(qa.freshRoot({ root, capturedAt: now + 10 }, now), undefined, '미래 시각은 믿지 않음');
  assert.equal(qa.freshRoot(undefined, now), undefined);
});

test('관문: 방금 읽은 화면을 받으면 덤프하지 않고 포커스만 본다. 오래된 화면이면 다시 덤프한다', async () => {
  const f = guarded(fakeDevice(appDef, 'g1'));
  f.open('home');
  const seen = await h.dumpHierarchy(f.dev);
  f.log.length = 0;
  await f.dev.inputGuard('tap', seen);
  assert.equal(dumps(f), 0, '방금 읽은 화면이면 다시 덤프하지 않음');
  assert.equal(focus(f), 1, '포커스 창은 본다');
  f.log.length = 0;
  await f.dev.inputGuard('tap', { ...seen, capturedAt: Date.now() - 5000 });
  assert.equal(dumps(f), 1, '오래된 화면이면 다시 덤프');
  f.log.length = 0;
  await f.dev.inputGuard('tap');
  assert.equal(dumps(f), 1, '받은 화면이 없으면 덤프');
});

test('관문: 오래된 깨끗한 화면을 받아도 지금 결제 창이면 막는다', async () => {
  const f = guarded(fakeDevice(appDef, 'g2'));
  f.open('home');
  const clean = await h.dumpHierarchy(f.dev);
  f.open('home', 'pay');
  await assert.rejects(f.dev.inputGuard('tap', { ...clean, capturedAt: Date.now() - 5000 }), /결제 창\(com\.android\.vending\)/);
  // 방금 읽은 깨끗한 트리를 받아도 포커스 창이 결제 창이면 막는다
  await assert.rejects(f.dev.inputGuard('tap', { ...clean, capturedAt: Date.now() }), /결제 창\(com\.android\.vending\)/);
});

test('스크립트 tap·type into: 요소를 찾은 화면을 관문에 넘겨 누르기 한 번에 덤프가 한 번이다', async () => {
  const f = guarded(fakeDevice(appDef, 'g3'));
  f.open('home');
  const script = parseScript(`name: 관문
app: ${PKG}
steps:
  - type: { text: "hi", into: { id: name } }
  - tap: { id: buy }
`);
  f.log.length = 0;
  const r = await runScript(f.dev, script, { screenshots: 'none', guardDanger: false });
  // 결제 창으로 넘어간 뒤 다음 단계는 없으니 통과. tap 단계: 찾기 덤프 1회 + 관문은 덤프 없음
  const cmds = f.commands();
  const tapIdx = cmds.findIndex((c) => c.startsWith('input tap 540 145'));
  assert.ok(tapIdx > 0, `눌렀다: ${r.verdict} ${cmds.join(' | ')}`);
  const before = cmds.slice(0, tapIdx);
  const lastDump = before.findLastIndex((c) => c.startsWith('uiautomator dump'));
  const prevInput = before.findLastIndex((c) => c.startsWith('input '));
  const between = before.slice(prevInput + 1).filter((c) => c.startsWith('uiautomator dump')).length;
  assert.equal(between, 1, `앞 입력 뒤 buy 누르기까지 덤프 ${between}회 (찾기 1회여야): ${before.slice(prevInput + 1).join(' | ')}`);
  assert.ok(lastDump > prevInput);
});
