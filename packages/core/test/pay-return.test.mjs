// 결제 뒤 앱 복귀 검사 (#180): 결제 창 판정이 본 앞 창을 모아 "결제 창에 다녀와 지금 앱이 앞" 이면 통과
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const home = mkdtempSync(join(import.meta.dirname, '.test-home-'));
process.env.DROIDLENS_HOME = home;
process.env.DROIDLENS_AGENT = '0';
after(() => rmSync(home, { recursive: true, force: true }));

const qa = await import('../dist/qa/index.js');
const { evaluateAssertion, runScript, parseScript, describeAssertion } = await import('../dist/script.js');
const { fakeDevice } = await import('./fake-device.mjs');

const PKG = 'com.example.shop';
const PAY = 'com.android.vending';
const appDef = {
  pkg: PKG,
  launch: 'home',
  screens: {
    home: { activity: `${PKG}.HomeActivity`, buttons: [{ id: 'buy', text: 'Buy', bounds: [0, 100, 1080, 190], go: 'pay' }] },
    pay: { pkg: PAY, activity: `${PAY}.billing.Activity`, buttons: [{ id: 'ok', text: '확인', bounds: [0, 100, 1080, 190], go: '@back' }] },
  },
};
const A = { paymentReturn: true, timeout: 0 };

test('결제 창에 다녀와 앱이 앞이면 통과하고 근거에 결제 앱이 남는다', async () => {
  const f = fakeDevice(appDef, 'p1');
  f.open('home');
  const ev = await evaluateAssertion(f.dev, PKG, A, { since: 0, fronts: [[PKG], [PAY], [PKG]] });
  assert.match(ev, /결제 창\(com\.android\.vending\)에 다녀와 앱으로 돌아옴/);
});

test('결제 창에 안 다녀왔거나, 결제 창이 아닌 다른 앱만 다녀왔거나, 아직 결제 창이면 실패한다', async () => {
  const f = fakeDevice(appDef, 'p2');
  f.open('home');
  await assert.rejects(evaluateAssertion(f.dev, PKG, A, { since: 0, fronts: [[PKG]] }), /결제 창에 다녀와/);
  await assert.rejects(evaluateAssertion(f.dev, PKG, A, { since: 0 }), /결제 창에 다녀와/);
  await assert.rejects(evaluateAssertion(f.dev, PKG, A, { since: 0, fronts: [[PKG], ['com.android.chrome'], [PKG]] }), /결제 창에 다녀와/);
  f.open('home', 'pay');
  await assert.rejects(evaluateAssertion(f.dev, PKG, A, { since: 0, fronts: [[PKG], [PAY]] }), /앞 화면 com\.android\.vending/);
});

test('포커스는 앱이어도 결제 팝업이 아직 보이면 돌아온 것으로 보지 않는다', async () => {
  const f = fakeDevice(appDef, 'p3');
  f.open('home');
  f.setOverlay(PAY);
  await assert.rejects(evaluateAssertion(f.dev, PKG, A, { since: 0, fronts: [[PKG], [PKG, PAY]] }), /보이는 결제 창 com\.android\.vending/);
  f.setOverlay(null);
  await evaluateAssertion(f.dev, PKG, A, { since: 0, fronts: [[PKG], [PKG, PAY]] });
});

test('스크립트 실행: 관문이 본 앞 창을 모아 결제 복귀 검사에 넘긴다', async () => {
  const f = fakeDevice(appDef, 'p4');
  const plan = { app: PKG, paymentTest: { enabled: true, packages: [] }, cases: [{ id: 'TC-1', danger: true, allowDanger: true }] };
  f.dev.inputGuard = qa.externalInputGuard(f.dev, async () => ({ plan, caseId: 'TC-1' }));
  f.open('home');
  const script = parseScript(`name: 결제 복귀
app: ${PKG}
steps:
  - tap: { id: buy }
  - tap: { text: 확인 }
  - assert: { paymentReturn: true }
`);
  const r = await runScript(f.dev, script, { screenshots: 'none', guardDanger: false });
  assert.equal(r.verdict, 'pass', JSON.stringify(r.steps?.map((s) => [s.title, s.status, s.detail])));
  assert.equal(f.dev.onFront, undefined, '실행이 끝나면 훅을 되돌린다');
});

test('설명 문구', () => {
  assert.equal(describeAssertion({ paymentReturn: true }), '결제 창에 다녀와 앱으로 돌아옴');
});

test('paymentReturn 판정 함수는 그대로', () => {
  assert.deepEqual(qa.paymentReturn([PKG, PAY, PKG], PKG), { visited: [PAY], returned: true });
});
