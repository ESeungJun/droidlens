// sidecar 틀 통신·Tauri Host 시험 (#190). TS 를 esbuild 로 dist-test 에 묶어 불러온다(Node 22 에서도 돌게)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
let F, H, C, L;
before(async () => {
  await build({
    entryPoints: { frame: here + '../sidecar/frame.ts', host: here + '../sidecar/host-tauri.ts', log: here + '../sidecar/log.ts', channels: here + '../../desktop/src/shared/channels.ts' },
    bundle: true, platform: 'node', format: 'esm', outdir: here + '../dist-test', logLevel: 'silent',
  });
  F = await import(here + '../dist-test/frame.js');
  H = await import(here + '../dist-test/host.js');
  C = await import(here + '../dist-test/channels.js');
  L = await import(here + '../dist-test/log.js');
});

test('JSON 틀은 조각나 들어와도 하나로 모은다', () => {
  const a = F.encodeJson({ t: 'call', id: 1, ch: 'devices', args: [] });
  const b = F.encodeJson({ t: 'call', id: 2, ch: 'tap', args: ['s', 1, 2] });
  const all = Buffer.concat([a, b]);
  const d = new F.FrameDecoder();
  const got = [];
  for (let i = 0; i < all.length; i += 3) got.push(...d.push(all.subarray(i, i + 3)));
  assert.deepEqual(got.map((f) => f.json.id), [1, 2]);
});

test('바이너리 틀은 바이트를 그대로 지난다(줄바꿈·0 바이트 포함)', () => {
  const bytes = new Uint8Array([0, 10, 13, 255, 0x89, 0x50]);
  const [f] = new F.FrameDecoder().push(F.encodeBin({ t: 'res', id: 7 }, bytes));
  assert.equal(f.kind, F.KIND_BIN);
  assert.deepEqual(f.meta, { t: 'res', id: 7 });
  assert.deepEqual([...f.bytes], [...bytes]);
});

test('모르는 종류·너무 큰 길이는 throw(연결을 끊게)', () => {
  assert.throws(() => new F.FrameDecoder().push(Buffer.from([9, 0, 0, 0, 0])));
  const big = Buffer.alloc(5); big.writeUInt8(1, 0); big.writeUInt32BE(F.MAX_BODY + 1, 1);
  assert.throws(() => new F.FrameDecoder().push(big));
  const badMeta = Buffer.alloc(9); badMeta.writeUInt8(2, 0); badMeta.writeUInt32BE(4, 1); badMeta.writeUInt32BE(100, 5);
  assert.throws(() => new F.FrameDecoder().push(badMeta));
});

function fakeOut() {
  const sent = [];
  return { sent, out: { json: (v) => sent.push({ json: v }), bin: (meta, bytes) => sent.push({ meta, bytes }) } };
}

test('Host 요청은 hid 로 묻고 답을 받으면 끝난다', async () => {
  const { sent, out } = fakeOut();
  const { host, settle } = H.createTauriHost(out, {});
  const p = host.openFiles({ multiple: true, filters: [] });
  const q = sent.at(-1).json;
  assert.equal(q.t, 'host');
  assert.equal(q.host, 'openFiles');
  settle(q.hid, { ok: true, data: ['/a', '/b'] });
  assert.deepEqual(await p, ['/a', '/b']);
  const c = host.saveFile({ defaultPath: '/x', filters: [] });
  settle(sent.at(-1).json.hid, { ok: true, data: null });
  assert.equal(await c, undefined, '취소하면 undefined');
  const e = host.copyText('x');
  settle(sent.at(-1).json.hid, { ok: false, error: '클립보드 실패' });
  await assert.rejects(e, /클립보드 실패/, '실패가 처리기까지 올라온다');
});

test('끊기면 기다리던 Host 요청을 모두 실패로 끝낸다', async () => {
  const { out } = fakeOut();
  const { host, failAll } = H.createTauriHost(out, {});
  const p = host.showItemInFolder('/a');
  failAll('끊김');
  await assert.rejects(p, /끊김/);
});

test('openExternal 은 https 만, 계정 정보가 든 주소는 Rust 에 묻지도 않는다', async () => {
  const { sent, out } = fakeOut();
  const { host } = H.createTauriHost(out, {});
  for (const u of ['http://a.com', 'file:///etc/passwd', 'javascript:alert(1)', 'https://u:p@a.com', 'mailto:a@b']) await assert.rejects(host.openExternal(u));
  assert.equal(sent.length, 0);
});

test('setTheme 은 Rust 가 성공한 뒤에만 기억한다', async () => {
  const { sent, out } = fakeOut();
  const { host, settle } = H.createTauriHost(out, {});
  const p = host.setTheme('dark');
  assert.equal(host.theme(), 'system');
  settle(sent.at(-1).json.hid, { ok: true });
  await p;
  assert.equal(host.theme(), 'dark');
});

test('바이트를 품은 이벤트는 바이너리 틀로, 글자 이벤트는 JSON 으로', () => {
  const { sent, out } = fakeOut();
  const { host } = H.createTauriHost(out, {});
  host.send('mirror:packet', { id: 1, data: new Uint8Array([1, 2]), pts: 3 });
  host.send('qa:event', { kind: 'x' });
  assert.deepEqual([...sent[0].bytes], [1, 2]);
  assert.equal(sent[0].meta.payload.pts, 3);
  assert.equal(sent[1].json.ev, 'qa:event');
});

test('환경 변수로 경로·버전·패키징 여부를 안다', () => {
  const { host } = H.createTauriHost(fakeOut().out, { DROIDLENS_VERSION: '1.2.3', DROIDLENS_PACKAGED: '1', DROIDLENS_RESOURCES: '/r', DROIDLENS_DOWNLOADS: '/d' });
  assert.equal(host.version(), '1.2.3');
  assert.equal(host.isPackaged(), true);
  assert.equal(host.resourcesRoot(), '/r');
  assert.equal(host.path('downloads'), '/d');
});

test('채널 목록 판정', () => {
  assert.equal(C.isInvokeChannel('devices'), true);
  assert.equal(C.isInvokeChannel('hierarchy'), false);
  assert.equal(C.isInvokeChannel('__proto__'), false);
  assert.equal(C.isEventChannel('qa:event'), true);
  // 껍데기가 직접 보내는 sidecar 상태 이벤트도 화면이 들을 수 있다(Electron 에서는 오지 않을 뿐)
  assert.equal(C.isEventChannel('sidecar:restarted'), true);
  assert.equal(C.isEventChannel('sidecar:failed'), true);
  assert.equal(C.isEventChannel('sidecar:other'), false);
  // 화면이 시작할 때 설정 파일의 테마를 묻는다(Tauri 로 옮겨도 고른 테마가 남게)
  assert.equal(C.isInvokeChannel('themeGet'), true);
});

test('Tauri 껍데기의 자동 설치는 껍데기가 켠 빌드(DROIDLENS_SELF_UPDATE=1)에서만 한다', () => {
  const blocked = H.createTauriHost(fakeOut().out, { DROIDLENS_PACKAGED: '1' }).host;
  assert.match(blocked.selfUpdateBlocked(), /Tauri 시험 빌드에서는 자동 설치를 하지 않습니다/);
  assert.match(H.createTauriHost(fakeOut().out, { DROIDLENS_SELF_UPDATE: '0' }).host.selfUpdateBlocked(), /자동 설치를 하지 않습니다/);
  assert.equal(H.createTauriHost(fakeOut().out, { DROIDLENS_SELF_UPDATE: '1' }).host.selfUpdateBlocked(), undefined);
});

test('Tauri 껍데기 정보: 종류는 tauri, 앱 프로세스는 Rust 껍데기(DROIDLENS_SHELL_PID, 없으면 부모)', () => {
  const { host } = H.createTauriHost(fakeOut().out, { DROIDLENS_SHELL_PID: '4321' });
  assert.equal(host.kind, 'tauri');
  assert.equal(host.appPid(), 4321);
  assert.equal(H.createTauriHost(fakeOut().out, { DROIDLENS_SHELL_PID: 'x' }).host.appPid(), process.ppid);
});

test('언어 설정도 설정 파일로 옮기고, MCP 를 다시 등록하면 화면에 알린다', () => {
  assert.equal(C.isInvokeChannel('langGet'), true);
  assert.equal(C.isInvokeChannel('setLang'), true);
  assert.equal(C.isEventChannel('mcp:migrated'), true);
});

test('sidecar 로그는 상한을 넘으면 .1 로 밀고, 디버그 줄은 debug 일 때만 파일에 남긴다', async () => {
  const { mkdtempSync, readFileSync, existsSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(here + '../dist-test/log-');
  try {
    const quiet = L.createLog({ dir, debug: false, max: 200, stderr: () => {} });
    quiet.debug('디버그 줄');
    assert.equal(existsSync(quiet.file), false, 'debug 가 아니면 디버그 줄은 파일에 안 남김');
    quiet.log('경고', 1);
    assert.match(readFileSync(quiet.file, 'utf8'), /경고 1/);
    for (let i = 0; i < 10; i++) quiet.log('x'.repeat(40));
    assert.ok(existsSync(quiet.file + '.1'), '상한을 넘으면 .1 로 민다');
    assert.ok(readFileSync(quiet.file).length <= 200, '지금 파일은 상한 아래');
    const loud = L.createLog({ dir, debug: true, max: 10_000, stderr: () => {} });
    loud.debug('디버그 켜짐');
    assert.match(readFileSync(loud.file, 'utf8'), /디버그 켜짐/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sidecar 바이너리 이벤트 틀 본문을 Rust 가 그대로 넘기면 init.js 가 미러 조각으로 푼다', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const code = readFileSync(here + '../src-tauri/src/init.js', 'utf8');
  const channels = [];
  class Channel { constructor() { channels.push(this); } }
  const window = { __TAURI__: { core: { Channel, invoke: async () => 'ready' }, event: { listen: () => Promise.resolve(() => {}) } } };
  vm.runInNewContext(code, { window, queueMicrotask, ArrayBuffer, Uint8Array, DataView, TextDecoder, JSON, Map, Set, Object, String, Promise, Date });
  const got = [];
  window.dl.on('mirror:packet', (p) => got.push(p));
  // host-tauri.ts send 가 만드는 틀 → 머리 5바이트를 뺀 본문(Rust 가 Channel 로 넘기는 것)
  const bytes = new Uint8Array([0, 0, 0, 1, 0x65, 10, 0]);
  const framed = F.encodeBin({ t: 'ev', ev: 'mirror:packet', payload: { id: 2, config: false, key: true, pts: 5 } }, bytes);
  const body = framed.subarray(5);
  channels[0].onmessage(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
  assert.equal(got.length, 1);
  assert.equal(got[0].id, 2);
  assert.equal(got[0].key, true);
  assert.deepEqual([...got[0].data], [...bytes]);
});
