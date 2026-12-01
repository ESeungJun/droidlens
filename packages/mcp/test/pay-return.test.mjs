// 결제 뒤 앱 복귀 (#180): 시나리오 동안 결제 창 판정이 본 앞 창을 모아 scenario_step assert paymentReturn 으로 판정한다
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { start, ui } from './harness.mjs';

let s;
before(async () => {
  s = await start();
});
after(async () => {
  await s.close();
});

const appUi = () => ui({ cls: 'android.widget.Button', text: '구독', bounds: [0, 0, 100, 100], clickable: true });
const step = (extra = {}) => s.call('scenario_step', { title: '결제 뒤 앱으로 돌아옴', assert: { paymentReturn: true, timeout: 0 }, screenshot: false, ...extra });

test('시나리오에서 결제 창을 본 뒤 앱으로 돌아오면 paymentReturn 이 통과하고, 새 시나리오는 기록을 비운다', async () => {
  s.setUi(appUi());
  s.setFile('focus.txt', 'com.example.app/com.example.app.MainActivity');
  await s.call('scenario_start', { name: '결제 복귀', packageName: 'com.example.app' });

  // 아직 결제 창에 안 갔다
  const before = await step();
  assert.match(before.text, /다녀온 결제 창 없음/);

  // 결제 창이 앞에 온다: 읽기는 막히지만(TC 밖) 관문이 본 앞 창은 기록된다
  s.setFile('focus.txt', 'com.android.vending/com.android.vending.billing.Activity');
  assert.equal((await s.call('view_hierarchy')).isError, true);

  // 앱으로 돌아왔다
  s.setFile('focus.txt', 'com.example.app/com.example.app.MainActivity');
  const back = await step();
  assert.match(back.text, /결제 창\(com\.android\.vending\)에 다녀와 앱으로 돌아옴/, back.text);

  // 새 시나리오는 앞 창 기록을 비운다
  await s.call('scenario_finish', { verdict: 'pass', summary: 'x' }).catch(() => undefined);
  await s.call('scenario_start', { name: '다른 시나리오', packageName: 'com.example.app' });
  assert.match((await step()).text, /다녀온 결제 창 없음/);
  await s.call('scenario_finish', { verdict: 'fail', summary: 'x' }).catch(() => undefined);
});

test('assert 설명에 paymentReturn 이 있다', async () => {
  const { tools } = await s.client.listTools();
  const desc = JSON.stringify(tools.find((t) => t.name === 'scenario_step'));
  assert.match(desc, /paymentReturn/);
});
