// 배포 준비 시험 (#190 4단계): 묶는 Node 고정·체크섬, 릴리스 파일 이름, 업데이트 설치 단계, MCP 등록 명령
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
let N, R, U, M;
before(async () => {
  await build({
    entryPoints: {
      'update-steps': here + '../../desktop/src/main/update-steps.ts',
      'mcp-command': here + '../../desktop/src/main/mcp-command.ts',
    },
    bundle: true, platform: 'node', format: 'esm', outdir: here + '../dist-test', logLevel: 'silent',
    // core 가 묶는 CommonJS 의존성이 require 를 쓴다(sidecar/build.mjs 와 같은 머리)
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  N = await import(here + '../../../scripts/fetch-node.mjs');
  R = await import(here + '../scripts/collect.mjs');
  U = await import(here + '../dist-test/update-steps.js');
  M = await import(here + '../dist-test/mcp-command.js');
});

test('묶는 Node 는 버전과 네 대상의 SHA256 을 고정한다', () => {
  assert.match(N.NODE_VERSION, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(Object.keys(N.NODE_SHA256).sort(), ['darwin-arm64', 'darwin-x64', 'win-arm64', 'win-x64']);
  for (const v of Object.values(N.NODE_SHA256)) assert.match(v, /^[0-9a-f]{64}$/);
});

test('Node 압축 파일 이름과 꺼낼 위치는 nodejs.org 배치와 같다', () => {
  const v = N.NODE_VERSION;
  assert.deepEqual(N.nodeArchive('darwin-arm64'), {
    file: `node-v${v}-darwin-arm64.tar.gz`,
    url: `https://nodejs.org/dist/v${v}/node-v${v}-darwin-arm64.tar.gz`,
    member: `node-v${v}-darwin-arm64/bin/node`,
    license: `node-v${v}-darwin-arm64/LICENSE`,
    out: 'node',
  });
  const w = N.nodeArchive('win-arm64');
  assert.equal(w.file, `node-v${v}-win-arm64.zip`);
  assert.equal(w.member, `node-v${v}-win-arm64/node.exe`);
  assert.equal(w.out, 'node.exe');
  // Linux 는 묶지 않는다(2026-12-01 사용자)
  assert.throws(() => N.nodeArchive('linux-x64'), /묶지 않는 대상/);
  assert.equal(N.hostTarget('linux', 'x64'), undefined);
  assert.equal(N.hostTarget('darwin', 'arm64'), 'darwin-arm64');
  assert.equal(N.hostTarget('win32', 'x64'), 'win-x64');
});

test('받은 Node 압축 파일이 고정한 체크섬과 다르면 거절한다', () => {
  assert.throws(() => N.verifySha256(Buffer.from('가짜'), 'darwin-arm64'), /SHA256 불일치/);
});

test('릴리스 파일 이름은 업데이터가 찾는 Electron 때 규칙 그대로다', () => {
  assert.deepEqual(R.artifactNames('0.17.0', 'aarch64-apple-darwin'), { dmg: 'DroidLens-0.17.0-mac-arm64.dmg', zip: 'DroidLens-0.17.0-mac-arm64.zip' });
  assert.deepEqual(R.artifactNames('0.17.0', 'x86_64-apple-darwin'), { dmg: 'DroidLens-0.17.0-mac-x64.dmg', zip: 'DroidLens-0.17.0-mac-x64.zip' });
  assert.deepEqual(R.artifactNames('0.17.0', 'x86_64-pc-windows-msvc'), { exe: 'DroidLens-0.17.0-win-x64.exe' });
  assert.deepEqual(R.artifactNames('0.17.0', 'aarch64-pc-windows-msvc'), { exe: 'DroidLens-0.17.0-win-arm64.exe' });
  assert.throws(() => R.artifactNames('0.17.0', 'x86_64-unknown-linux-gnu'), /묶지 않는 대상/);
  assert.equal(R.nodeTargetOf('x86_64-apple-darwin'), 'darwin-x64');
  assert.equal(R.nodeTargetOf('aarch64-pc-windows-msvc'), 'win-arm64');
});

test('mac 번들 위치는 자원 폴더에서 구한다(Electron·Tauri 모두 …/X.app/Contents/Resources)', () => {
  assert.equal(U.macBundleOf('/Applications/DroidLens.app/Contents/Resources'), '/Applications/DroidLens.app');
});

test('mac 교체 스크립트는 넘긴 프로세스가 모두 끝난 뒤 바꾼다(Tauri 는 껍데기·sidecar 둘 다)', () => {
  const s = U.macSwapScript({ log: '/h/.droidlens/update.log', label: '0.1.0 -> 0.2.0', pids: [11, 22], target: '/A/DroidLens.app', newApp: '/t/u/DroidLens.app', dir: '/t' });
  assert.match(s, /while kill -0 11 2>\/dev\/null \|\| kill -0 22 2>\/dev\/null; do sleep 0\.3; done/);
  assert.match(s, /mv '\/A\/DroidLens\.app' '\/A\/DroidLens\.app\.old'/);
  assert.match(s, /open '\/A\/DroidLens\.app'/);
  assert.throws(() => U.macSwapScript({ log: '/l', label: 'x', pids: [Number.NaN], target: '/a', newApp: '/b', dir: '/c' }), /프로세스 번호/);
});

test('Windows 설치: Electron NSIS 는 그대로, Tauri NSIS 는 앱이 끝난 뒤 /S /UPDATE /R 로 조용히 설치하고 다시 띄운다', () => {
  assert.deepEqual(U.winInstall({ shell: 'electron', file: 'C:\\t\\DroidLens-1.exe', pids: [5] }), { cmd: 'C:\\t\\DroidLens-1.exe', args: ['/S', '--force-run'] });
  const t = U.winInstall({ shell: 'tauri', file: "C:\\Users\\o'k\\DroidLens-1.exe", pids: [5, 6] });
  assert.equal(t.cmd, 'powershell.exe');
  const cmd = t.args.at(-1);
  // node.exe(sidecar)도 설치 폴더에 있어 끝나기 전에 덮어쓰면 실패한다. 껍데기와 sidecar 를 모두 기다린다
  assert.match(cmd, /Wait-Process -Id 5,6 -ErrorAction SilentlyContinue/);
  assert.match(cmd, /Start-Process -FilePath 'C:\\Users\\o''k\\DroidLens-1\.exe' -ArgumentList '\/S','\/UPDATE','\/R'/);
  assert.throws(() => U.winInstall({ shell: 'tauri', file: 'x.exe', pids: [1.5] }), /프로세스 번호/);
});

test('MCP 등록 명령: Electron 은 실행 파일을 Node 로 쓰고, Tauri 는 묶은 node 를 그대로 쓴다', () => {
  assert.deepEqual(M.mcpAddArgs({ execPath: '/A/DroidLens.app/Contents/MacOS/DroidLens', script: '/r/mcp.mjs', electron: true }), [
    'mcp', 'add', '--scope', 'user', 'droidlens', '-e', 'ELECTRON_RUN_AS_NODE=1', '--', '/A/DroidLens.app/Contents/MacOS/DroidLens', '/r/mcp.mjs',
  ]);
  assert.deepEqual(M.mcpAddArgs({ execPath: '/A/DroidLens.app/Contents/Resources/node', script: '/r/mcp.mjs', electron: false }), [
    'mcp', 'add', '--scope', 'user', 'droidlens', '--', '/A/DroidLens.app/Contents/Resources/node', '/r/mcp.mjs',
  ]);
});

test('옛 Electron 실행 파일로 등록된 MCP 만 다시 등록한다', () => {
  const node = '/A/DroidLens.app/Contents/Resources/node';
  const old = { type: 'stdio', command: '/A/DroidLens.app/Contents/MacOS/DroidLens', args: ['/A/DroidLens.app/Contents/Resources/mcp/droidlens-mcp.mjs'], env: { ELECTRON_RUN_AS_NODE: '1' } };
  assert.equal(M.mcpNeedsMove(old, node), true);
  // 이미 새 명령이거나, 사용자가 다른 node 로 직접 등록한 것은 건드리지 않는다
  assert.equal(M.mcpNeedsMove({ command: node, args: [] }, node), false);
  assert.equal(M.mcpNeedsMove({ command: '/usr/local/bin/node', args: ['/x/droidlens-mcp.mjs'] }, node), false);
  assert.equal(M.mcpNeedsMove(undefined, node), false);
  assert.equal(M.mcpNeedsMove({ command: 3, env: { ELECTRON_RUN_AS_NODE: '1' } }, node), false);
});
