// 메인 창 초기화 스크립트(src-tauri/src/init.js) 시험 (#190). 가짜 window.__TAURI__ 위에서 돌린다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../src-tauri/src/init.js', import.meta.url), 'utf8');

function boot({ shell = 'ready' } = {}) {
  const calls = [];
  let emit = null;
  let listens = 0;
  const clock = { now: 0 };
  const channels = [];
  class Channel {
    constructor() {
      channels.push(this);
      this.onmessage = () => {};
    }
  }
  const window = {
    __TAURI__: {
      core: { Channel, invoke: async (cmd, a) => (calls.push({ cmd, ...a }), cmd === 'dl_events' ? shell : { ok: true }) },
      event: { listen: (name, cb) => { listens++; if (name === 'dl-ev') emit = (ev, payload) => cb({ payload: { ev, payload } }); return Promise.resolve(() => {}); } },
    },
  };
  const FakeDate = { now: () => clock.now };
  vm.runInNewContext(code, { window, queueMicrotask, ArrayBuffer, Uint8Array, DataView, TextDecoder, JSON, Map, Set, Object, String, Promise, Date: FakeDate });
  // 바이너리 이벤트 한 개를 Rust 가 Channel 로 보내는 모양([메타 길이 4][메타 JSON][바이트])으로 넣는다
  const sendBin = (meta, bytes) => {
    const m = new TextEncoder().encode(JSON.stringify(meta));
    const buf = new Uint8Array(4 + m.length + bytes.length);
    new DataView(buf.buffer).setUint32(0, m.length);
    buf.set(m, 4);
    buf.set(bytes, 4 + m.length);
    channels[0].onmessage(buf.buffer);
  };
  return { dl: window.dl, calls, emit: (...a) => emit(...a), listens: () => listens, clock, channels, sendBin };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('invoke 는 끝에 붙은 undefined 인자만 잘라 낸다', async () => {
  const { dl, calls } = boot();
  calls.length = 0;
  await dl.invoke('qaRuns', 'a', undefined, 'b', undefined, undefined);
  await dl.invoke('devices', undefined);
  assert.deepEqual([...calls[0].args], ['a', undefined, 'b'], '가운데 undefined 는 자리를 지킨다');
  assert.deepEqual([...calls[1].args], []);
});

test('dl-ev 는 on 을 부르기 전부터 듣는다', () => {
  const { listens } = boot();
  assert.equal(listens(), 1);
});

test('듣는 쪽이 붙기 전에 온 이벤트는 모아 두었다가 처음 붙는 쪽에 넘긴다', async () => {
  const { dl, emit } = boot();
  emit('sidecar:failed', null);
  emit('device:changed', { n: 1 });
  const got = [];
  dl.on('sidecar:failed', (p) => got.push(['f', p]));
  await tick();
  assert.deepEqual(got, [['f', null]]);
  emit('sidecar:failed', 2);
  assert.deepEqual(got.at(-1), ['f', 2], '붙은 뒤에는 바로 넘긴다');
  const later = [];
  dl.on('sidecar:failed', (p) => later.push(p));
  await tick();
  assert.deepEqual(later, [], '모아 둔 것은 한 번만 넘긴다');
});

test('모아 두는 이벤트는 100개까지만', async () => {
  const { dl, emit } = boot();
  for (let i = 0; i < 150; i++) emit('mirror:frame', i);
  const got = [];
  dl.on('mirror:frame', (p) => got.push(p));
  await tick();
  assert.equal(got.length, 100);
});

test('on 이 돌려준 함수로 떼면 더 받지 않는다', () => {
  const { dl, emit } = boot();
  const got = [];
  const off = dl.on('x', (p) => got.push(p));
  emit('x', 1);
  off();
  emit('x', 2);
  assert.deepEqual(got, [1]);
});

test('바이너리 이벤트 Channel 을 처음에 한 번 열어 dl_events 로 넘긴다', () => {
  const { calls, channels } = boot();
  assert.equal(channels.length, 1);
  const reg = calls.filter((c) => c.cmd === 'dl_events');
  assert.equal(reg.length, 1);
  assert.equal(reg[0].channel, channels[0]);
});

test('Channel 로 온 미러 조각은 Electron 과 같은 {id, data: Uint8Array, config, key, pts} 로 넘긴다', () => {
  const { dl, sendBin } = boot();
  const got = [];
  dl.on('mirror:packet', (p) => got.push(p));
  sendBin({ ev: 'mirror:packet', payload: { id: 3, config: false, key: true, pts: 99 } }, new Uint8Array([0, 0, 0, 1, 0x65, 10, 13]));
  assert.equal(got.length, 1);
  assert.equal(got[0].id, 3);
  assert.equal(got[0].key, true);
  assert.equal(got[0].pts, 99);
  assert.ok(got[0].data instanceof Uint8Array);
  assert.deepEqual([...got[0].data], [0, 0, 0, 1, 0x65, 10, 13]);
});

test('형식이 틀린 Channel 메시지는 버린다(앱이 죽지 않게)', () => {
  const { dl, channels } = boot();
  const got = [];
  dl.on('mirror:packet', (p) => got.push(p));
  channels[0].onmessage(new Uint8Array([0, 0, 0, 50, 1]).buffer);
  channels[0].onmessage(new Uint8Array([0, 0]).buffer);
  channels[0].onmessage('글자');
  assert.deepEqual(got, []);
});

test('모아 둔 이벤트는 붙은 직후 새로 온 이벤트보다 먼저, 순서대로 넘긴다', async () => {
  const { dl, emit } = boot();
  emit('qa:event', 1);
  emit('qa:event', 2);
  const got = [];
  dl.on('qa:event', (p) => got.push(p));
  emit('qa:event', 3);
  await tick();
  assert.deepEqual(got, [1, 2, 3]);
});

test('오래 묵은 이벤트(10초 넘음)는 늦게 붙는 쪽에 넘기지 않는다', async () => {
  const { dl, emit, clock } = boot();
  emit('logcat', 'old');
  clock.now = 9_000;
  emit('logcat', 'fresh');
  clock.now = 12_000;
  const got = [];
  dl.on('logcat', (p) => got.push(p));
  await tick();
  assert.deepEqual(got, ['fresh']);
});

// ── PR #195 리뷰 지적(재현 A·B·C)과 상태 조회 ──

test('듣는 쪽 없는 채널이 100칸을 채워도 10초 지나면 다른 채널 이벤트를 받는다', async () => {
  const { dl, emit, clock } = boot();
  for (let i = 0; i < 100; i++) emit('progress', { i });
  clock.now = 60_000;
  emit('sidecar:failed', null);
  const got = [];
  dl.on('sidecar:failed', () => got.push(1));
  await tick();
  assert.equal(got.length, 1);
});

test('바이트 이벤트(미러 조각)는 듣는 쪽이 없으면 모아 두지 않고 버린다', async () => {
  const { dl, sendBin } = boot();
  const off = dl.on('mirror:packet', () => {});
  off();
  for (let i = 0; i < 100; i++) sendBin({ t: 'ev', ev: 'mirror:packet', payload: { id: 1 } }, new Uint8Array(1000));
  const got = [];
  dl.on('mirror:packet', (p) => got.push(p));
  await tick();
  assert.equal(got.length, 0);
});

test('붙자마자 떨어지면 모아 둔 이벤트는 다음에 붙는 쪽이 받는다', async () => {
  const { dl, emit } = boot();
  emit('qa:event', { a: 1 });
  const off = dl.on('qa:event', () => {});
  off();
  await tick();
  const got = [];
  dl.on('qa:event', (p) => got.push(p));
  await tick();
  assert.deepEqual(got, [{ a: 1 }]);
});

test('껍데기가 sidecar 를 못 띄운 상태(failed)면 시작할 때 sidecar:failed 를 넘긴다', async () => {
  const { dl } = boot({ shell: 'failed' });
  await tick();
  const got = [];
  dl.on('sidecar:failed', (p) => got.push(p));
  await tick();
  assert.deepEqual(got, [null]);
});

test('껍데기가 ready 면 시작할 때 아무것도 넘기지 않는다', async () => {
  const { dl } = boot({ shell: 'ready' });
  await tick();
  const got = [];
  dl.on('sidecar:failed', (p) => got.push(p));
  await tick();
  assert.deepEqual(got, []);
});

test('Rust 가 sidecar 틀 본문을 그대로 넘겨 메타에 t 가 섞여 있어도 읽는다', () => {
  const { dl, sendBin } = boot();
  const got = [];
  dl.on('mirror:packet', (p) => got.push(p));
  sendBin({ t: 'ev', ev: 'mirror:packet', payload: { id: 4, key: false, pts: 1 } }, new Uint8Array([7, 8]));
  assert.equal(got.length, 1);
  assert.equal(got[0].id, 4);
  assert.deepEqual([...got[0].data], [7, 8]);
});
