// 결제 창 입력 관문이 직전에 읽은 화면을 다시 덤프하지 않는다 (#178).
// 셀렉터로 누르면 요소를 찾으려고 화면을 한 번 읽는다. 누르기 직전 관문은 그 트리를 쓰고 포커스 창만 다시 본다
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { start, ui } from './harness.mjs';

let s;
before(async () => {
  s = await start();
});
after(async () => {
  await s.close();
});

const dumps = () => s.log().filter((l) => l === 'dump').length;
const isFocus = (l) => l.startsWith('dumpsys window') && !/^dumpsys window (displays|visible)/.test(l);
const focusReads = () => s.log().filter(isFocus).length;

test('셀렉터 tap 은 화면을 한 번만 덤프하고, 포커스 창은 누르기 직전에 다시 본다', async () => {
  s.setUi(ui({ cls: 'android.widget.Button', text: '다음', bounds: [0, 0, 100, 100], clickable: true }));
  s.clearLog();
  const r = await s.call('tap', { text: '다음' });
  assert.equal(r.isError, false, r.text);
  assert.ok(s.log().some((l) => l.startsWith('input tap')), '눌렀다');
  assert.equal(dumps(), 1, `덤프 ${dumps()}회: ${s.log().join(' | ')}`);
  // 마지막 포커스 확인이 input tap 바로 앞에 있다 (관문이 포커스는 그대로 직전에 본다)
  const log = s.log();
  const tapAt = log.findIndex((l) => l.startsWith('input tap'));
  const lastFocus = log.slice(0, tapAt).findLastIndex(isFocus);
  assert.ok(lastFocus >= 0 && focusReads() >= 1, '포커스 창을 본다');
  assert.ok(log.slice(lastFocus + 1, tapAt).every((l) => l !== 'dump'), '포커스 확인과 누르기 사이에 덤프가 없다');
  assert.ok(log.slice(0, tapAt).some((l) => l.startsWith('dumpsys window visible')), '재사용 전에 보이는 창 목록을 본다');
});

test('셀렉터 tap: 읽은 트리는 앱인데 그사이 포커스 없는 결제 팝업이 보이면 누르지 않는다', async () => {
  s.setUi(ui({ cls: 'android.widget.Button', text: '다음', bounds: [0, 0, 100, 100], clickable: true }));
  s.setFile('visible.txt', 'com.android.vending');
  s.clearLog();
  try {
    const r = await s.call('tap', { text: '다음' });
    assert.equal(r.isError, true, r.text);
    assert.match(r.text, /결제 창\(com\.android\.vending\)/);
    assert.ok(!s.log().some((l) => l.startsWith('input tap')), '누르지 않았다');
  } finally {
    s.setFile('visible.txt', '');
  }
});

test('좌표 tap(읽은 화면 없음)은 관문이 직접 덤프해 결제 팝업을 본다', async () => {
  s.setUi(ui({ cls: 'android.widget.Button', text: '다음', bounds: [0, 0, 100, 100], clickable: true }));
  s.clearLog();
  const r = await s.call('tap', { x: 50, y: 50 });
  assert.equal(r.isError, false, r.text);
  assert.ok(dumps() >= 1, '읽은 화면이 없으면 덤프한다');
});
