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
const visible = (f) => f.commands().filter((c) => c.startsWith('dumpsys window visible')).length;
const focus = (f) => f.commands().filter((c) => c.startsWith('dumpsys window') && !/^dumpsys window (displays|visible)/.test(c)).length;
const guarded = (f) => {
  f.dev.inputGuard = qa.externalInputGuard(f.dev, async () => ({}));
  return f;
};

test('freshRoot: FRESH_SCREEN_MS 안에 읽은 화면만 쓰고, 오래됐거나 시각이 미래면 다시 읽게 한다', () => {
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
  assert.equal(visible(f), 1, '보이는 창 목록도 본다 (덤프보다 싼 확인)');
  f.log.length = 0;
  await f.dev.inputGuard('tap', { ...seen, capturedAt: Date.now() - qa.FRESH_SCREEN_MS - 1000 });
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
  await assert.rejects(f.dev.inputGuard('tap', { ...clean, capturedAt: Date.now() - qa.FRESH_SCREEN_MS - 1000 }), /결제 창\(com\.android\.vending\)/);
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

test('관문: 방금 읽은 트리는 앱인데 그사이 포커스 없는 결제 팝업이 보이면 막는다', async () => {
  const f = guarded(fakeDevice(appDef, 'g4'));
  f.open('home');
  const seen = await h.dumpHierarchy(f.dev);
  // 포커스·트리는 앱 그대로, 보이는 창 목록에만 결제 창이 있다 (#127 꼴 팝업)
  f.setOverlay('com.android.vending');
  await assert.rejects(f.dev.inputGuard('tap', seen), /결제 창\(com\.android\.vending\)/);
  await assert.rejects(f.dev.inputGuard('key', { ...seen, capturedAt: Date.now() }), /결제 창\(com\.android\.vending\)/);
  f.setOverlay(null);
  await f.dev.inputGuard('tap', { ...seen, capturedAt: Date.now() });
});

test('관문: 보이는 창 목록을 못 읽으면 재사용하지 않고 덤프한다', async () => {
  const f = guarded(fakeDevice(appDef, 'g5'));
  f.open('home');
  const seen = await h.dumpHierarchy(f.dev);
  const shell = f.dev.shell.bind(f.dev);
  f.dev.shell = async (cmd, o) => (cmd.startsWith('dumpsys window visible') ? '' : shell(cmd, o));
  f.log.length = 0;
  await f.dev.inputGuard('tap', { ...seen, capturedAt: Date.now() });
  assert.equal(dumps(f), 1, '빈 목록은 못 읽은 것으로 보고 덤프');
});

test('덤프한 화면의 시각은 덤프 끝이 아니라 시작 시각이다', async () => {
  const f = fakeDevice(appDef, 'g6');
  f.open('home');
  const exec = f.dev.execOut.bind(f.dev);
  f.dev.execOut = async (cmd, o) => {
    const r = await exec(cmd, o);
    await new Promise((res) => setTimeout(res, 120));
    return r;
  };
  const before = Date.now();
  const hh = await h.dumpHierarchy(f.dev);
  assert.ok(hh.capturedAt - before < 60, `시작 시각이어야: ${hh.capturedAt - before}ms`);
});

test('관문: 보이는 결제 창이 여럿이면 하나라도 허용 밖이면 막는다', async () => {
  const f = fakeDevice(appDef, 'g7');
  const plan = { app: PKG, paymentTest: { enabled: true, packages: [] }, cases: [{ id: 'TC-1', danger: true, allowDanger: true }] };
  f.dev.inputGuard = qa.externalInputGuard(f.dev, async () => ({ plan, caseId: 'TC-1' }));
  f.open('home');
  const seen = await h.dumpHierarchy(f.dev);
  // Play 결제는 이 TC 에 허용, 카카오페이는 허용 목록 밖. 보이는 창 목록 순서는 Play 가 먼저
  f.setOverlay('com.android.vending\n    mOwnerUid=10002 package=com.kakaopay.app');
  await assert.rejects(f.dev.inputGuard('tap', { ...seen, capturedAt: Date.now() }), /결제 창\(com\.kakaopay\.app\)/);
});

const allowPlan = { app: PKG, paymentTest: { enabled: true, packages: [] }, cases: [{ id: 'TC-1', danger: true, allowDanger: true }] };

test('관문: 재사용 트리가 허용된 결제 창이어도 보이는 창에 허용 안 된 결제 창이 있으면 막는다', async () => {
  const f = fakeDevice(appDef, 'g8');
  f.dev.inputGuard = qa.externalInputGuard(f.dev, async () => ({ plan: allowPlan, caseId: 'TC-1' }));
  f.open('home', 'pay');
  const seen = await h.dumpHierarchy(f.dev);
  await f.dev.inputGuard('tap', { ...seen, capturedAt: Date.now() }); // Play 결제만이면 이 TC 에 허용
  f.setOverlay('com.kakaopay.app');
  await assert.rejects(f.dev.inputGuard('tap', { ...seen, capturedAt: Date.now() }), /결제 창\(com\.kakaopay\.app\)/);
});

test('paymentScreen: 포커스가 허용된 결제 창이어도 따로 본 허용 안 된 결제 창이 있으면 막는다', async () => {
  const f = fakeDevice(appDef, 'g9');
  f.open('home', 'pay');
  const ctx = { plan: allowPlan, caseId: 'TC-1' };
  assert.equal((await qa.paymentScreen(f.dev, ctx)).allowed, true);
  const a = await qa.paymentScreen(f.dev, ctx, undefined, ['com.kakaopay.app']);
  assert.equal(a.allowed, false);
  assert.equal(a.pkg, 'com.kakaopay.app');
});
