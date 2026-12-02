// 메인 창 초기화 스크립트(src-tauri/src/init.js) 시험 (#190). 가짜 window.__TAURI__ 위에서 돌린다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../src-tauri/src/init.js', import.meta.url), 'utf8');

function boot() {
  const calls = [];
  let emit = null;
  let listens = 0;
  const window = {
    __TAURI__: {
      core: { invoke: async (cmd, a) => (calls.push({ cmd, ...a }), { ok: true }) },
      event: { listen: (name, cb) => { listens++; if (name === 'dl-ev') emit = (ev, payload) => cb({ payload: { ev, payload } }); return Promise.resolve(() => {}); } },
    },
  };
  vm.runInNewContext(code, { window, queueMicrotask, ArrayBuffer, Uint8Array, Map, Set, Object, String });
  return { dl: window.dl, calls, emit: (...a) => emit(...a), listens: () => listens };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('invoke 는 끝에 붙은 undefined 인자만 잘라 낸다', async () => {
  const { dl, calls } = boot();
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
