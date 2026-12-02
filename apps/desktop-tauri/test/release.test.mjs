// 배포 준비 시험 (#190 4단계): 묶는 Node 고정·체크섬, 릴리스 파일 이름, 업데이트 설치 단계, MCP 등록 명령
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
let N, R, U, M, W, P, S;
before(async () => {
  await build({
    entryPoints: {
      'update-steps': here + '../../desktop/src/main/update-steps.ts',
      'mcp-command': here + '../../desktop/src/main/mcp-command.ts',
      'win-cmd': here + '../../desktop/src/main/win-cmd.ts',
      'setting-values': here + '../../desktop/src/shared/setting-values.ts',
    },
    bundle: true, platform: 'node', format: 'esm', outdir: here + '../dist-test', logLevel: 'silent',
    // core 가 묶는 CommonJS 의존성이 require 를 쓴다(sidecar/build.mjs 와 같은 머리)
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  N = await import(here + '../../../scripts/fetch-node.mjs');
  R = await import(here + '../scripts/collect.mjs');
  U = await import(here + '../dist-test/update-steps.js');
  M = await import(here + '../dist-test/mcp-command.js');
  W = await import(here + '../dist-test/win-cmd.js');
  S = await import(here + '../dist-test/setting-values.js');
  P = await import(here + '../scripts/node-pick.mjs');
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
  const t = U.winInstall({ shell: 'tauri', file: "C:\\Users\\o'k\\DroidLens-1.exe", pids: [5, 6], relaunch: 'C:\\A\\DroidLens.exe' });
  assert.equal(t.cmd, 'powershell.exe');
  const cmd = t.args.at(-1);
  // node.exe(sidecar)도 설치 폴더에 있어 끝나기 전에 덮어쓰면 실패한다. 껍데기와 sidecar 를 모두 기다린다
  assert.match(cmd, /Wait-Process -Id 5,6 -ErrorAction SilentlyContinue/);
  assert.match(cmd, /Start-Process -FilePath 'C:\\Users\\o''k\\DroidLens-1\.exe' -ArgumentList '\/S','\/UPDATE','\/R' -Wait -PassThru/);
  // 설치 프로그램이 실패하면(/R 은 성공할 때만 다시 띄운다) 옛 앱을 다시 띄운다
  assert.match(cmd, /if \(-not \$p -or \$p\.ExitCode -ne 0\) \{ Start-Process -FilePath 'C:\\A\\DroidLens\.exe' \}/);
  assert.throws(() => U.winInstall({ shell: 'tauri', file: 'x.exe', pids: [1.5], relaunch: 'a.exe' }), /프로세스 번호/);
  assert.throws(() => U.winInstall({ shell: 'tauri', file: 'x.exe', pids: [1] }), /다시 띄울/);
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

test('PowerShell 작은따옴표 글은 모양이 다른 작은따옴표(‘ ’ ‚ ‛)도 두 번 써서 끝나지 않게 한다', () => {
  assert.equal(U.psq("O’Brien"), "'O’’Brien'");
  assert.equal(U.psq("a'b‘c‚d‛e"), "'a''b‘‘c‚‚d‛‛e'");
});

test('mac 업데이트 서명 판정: 지금 앱과 같은 팀의 Apple Developer ID 서명만 설치한다', () => {
  assert.equal(U.parseTeamId('Executable=/A\nAuthority=Developer ID Application: X (CCX6HUC3AC)\nTeamIdentifier=CCX6HUC3AC\n'), 'CCX6HUC3AC');
  assert.equal(U.parseTeamId('Signature=adhoc\nTeamIdentifier=not set\n'), undefined);
  assert.equal(U.parseTeamId('code object is not signed at all'), undefined);
  const ok = { current: 'T1', currentValid: true, next: 'T1', nextValid: true };
  assert.equal(U.signatureProblem(ok), undefined);
  assert.match(U.signatureProblem({ ...ok, current: undefined }), /Developer ID 로 서명되지 않아/);
  // 지금 앱의 TeamIdentifier 가 있어도 Apple 이 발급한 Developer ID 체인이 아니면(직접 만든 인증서) 기준으로 쓰지 않는다
  assert.match(U.signatureProblem({ ...ok, currentValid: false }), /Developer ID 로 서명되지 않아/);
  // 직접 만든 인증서에 같은 OU 를 적어 서명한 번들: TeamIdentifier 는 같아도 Apple 기준 확인에 실패한다
  assert.match(U.signatureProblem({ ...ok, nextValid: false }), /Apple 이 발급한/);
  assert.match(U.signatureProblem({ ...ok, next: 'T2' }), /서명자\(T2\)가 지금 앱\(T1\)과 다릅니다/);
});

test('mac 서명 확인은 Apple 을 기준으로 한 Developer ID 요구 조건과 함께 돌린다(OU 위조를 막는다)', () => {
  const args = U.macVerifyArgs('/t/DroidLens.app', 'CCX6HUC3AC');
  assert.deepEqual(args.slice(0, 4), ['--verify', '--deep', '--strict', '-R']);
  assert.equal(args.at(-1), '/t/DroidLens.app');
  const req = args[4];
  assert.match(req, /^=anchor apple generic and /);
  assert.match(req, /certificate leaf\[subject\.OU\] = "CCX6HUC3AC"/);
  // Developer ID 중간 인증서와 Developer ID Application 잎 인증서 표시(Apple 만 넣을 수 있음)
  assert.match(req, /certificate 1\[field\.1\.2\.840\.113635\.100\.6\.2\.6\] exists/);
  assert.match(req, /certificate leaf\[field\.1\.2\.840\.113635\.100\.6\.1\.13\] exists/);
  // 팀 id 는 요구 조건 글에 들어가므로 형식이 다르면 거절한다
  for (const bad of ['', 'abc', 'CCX6HUC3AC" or true', 'CCX6HUC3A']) assert.throws(() => U.macVerifyArgs('/a', bad), /팀 id/);
});

test('mac 실측: 임시(ad-hoc)로 다시 서명한 번들은 Developer ID 요구 조건을 통과하지 못한다', { skip: process.platform !== 'darwin' }, async () => {
  const { execFileSync, spawnSync } = await import('node:child_process');
  const { mkdirSync, copyFileSync, rmSync } = await import('node:fs');
  const dir = here + '../dist-test/sig';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const bin = dir + '/true';
  copyFileSync('/usr/bin/true', bin);
  execFileSync('codesign', ['-f', '-s', '-', bin], { stdio: 'ignore' });
  const r = spawnSync('codesign', U.macVerifyArgs(bin, 'CCX6HUC3AC'), { encoding: 'utf8' });
  assert.notEqual(r.status, 0, r.stderr);
});

test('MCP 다시 등록: 임시 위치(App Translocation·DMG)에서 실행 중이면 하지 않는다', () => {
  assert.match(M.mcpSkipReason('/private/var/folders/x/T/AppTranslocation/U/d/DroidLens.app/Contents/Resources/node'), /임시 위치/);
  assert.match(M.mcpSkipReason('/Volumes/DroidLens/DroidLens.app/Contents/Resources/node'), /임시 위치/);
  assert.equal(M.mcpSkipReason('/Applications/DroidLens.app/Contents/Resources/node'), undefined);
  assert.equal(M.mcpSkipReason('C:\\Users\\a\\AppData\\Local\\DroidLens\\node.exe'), undefined);
});

test('MCP 다시 등록에 실패하면 읽어 둔 옛 항목으로 되돌리는 명령을 만든다', () => {
  const old = { type: 'stdio', command: '/A/DroidLens.app/Contents/MacOS/DroidLens', args: ['/A/mcp.mjs'], env: { ELECTRON_RUN_AS_NODE: '1' } };
  assert.deepEqual(M.mcpRestoreArgs(old), ['mcp', 'add', '--scope', 'user', 'droidlens', '-e', 'ELECTRON_RUN_AS_NODE=1', '--', '/A/DroidLens.app/Contents/MacOS/DroidLens', '/A/mcp.mjs']);
  assert.equal(M.mcpRestoreArgs(undefined), undefined);
  assert.equal(M.mcpRestoreArgs({ command: 3 }), undefined);
  assert.equal(M.mcpRestoreArgs({ command: '/n', args: ['a', 2] }), undefined);
});

test('Windows cmd.exe 로 넘기는 명령은 특수 문자(& ^ % 공백 따옴표)를 모두 이스케이프한다', () => {
  const r = W.winShellCommand('C:\\Users\\a&b\\AppData\\Roaming\\npm\\claude.cmd', ['mcp', 'C:\\Users\\a&b\\node.exe', '50%', 'say "hi"']);
  // 명령: 공백·& 를 ^ 로
  assert.equal(r.command, 'C:\\Users\\a^&b\\AppData\\Roaming\\npm\\claude.cmd');
  // .cmd 는 한 번 더 풀리므로 두 번 이스케이프
  assert.equal(r.args[1], '^^^"C:\\Users\\a^^^&b\\node.exe^^^"');
  assert.equal(r.args[2], '^^^"50^^^%^^^"');
  assert.equal(r.args[3], '^^^"say^^^ \\^^^"hi\\^^^"^^^"');
  // .exe 는 한 번만
  const e = W.winShellCommand('C:\\bin\\claude.exe', ['a&b']);
  assert.equal(e.args[0], '^"a^&b^"');
  // 따옴표 앞 역슬래시와 끝 역슬래시는 두 배로(CommandLineToArgvW 규칙)
  assert.equal(W.winShellCommand('x.exe', ['C:\\dir\\']).args[0], '^"C:\\dir\\\\^"');
});

test('Windows 에서는 시스템 tar(bsdtar)를 직접 쓴다(PATH 의 Git tar 는 zip 을 못 푼다)', () => {
  assert.equal(N.tarBin('win32', { SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\System32\\tar.exe');
  assert.equal(N.tarBin('darwin', {}), 'tar');
});

test('묶을 node 고르기: 출시 빌드는 SHA256 을 확인한 고정 버전만 쓴다', () => {
  const base = { vendored: '/v/node', vendoredExists: true, vendoredVersion: '26.13.1', want: '26.13.1', native: true, execPath: '/usr/bin/node' };
  assert.equal(P.chooseNode({ ...base, release: true }), '/v/node');
  assert.throws(() => P.chooseNode({ ...base, release: true, envBin: '/x/node' }), /DROIDLENS_NODE_BIN/);
  assert.throws(() => P.chooseNode({ ...base, release: true, vendoredVersion: '26.0.0' }), /26\.0\.0.*26\.13\.1/);
  assert.throws(() => P.chooseNode({ ...base, release: false, vendoredVersion: '26.0.0' }), /fetch-node/);
  assert.throws(() => P.chooseNode({ ...base, release: true, vendoredExists: false }), /fetch-node/);
  // 개발 묶기(--target 없음): 손으로 준 node·지금 node 를 받는다
  assert.equal(P.chooseNode({ ...base, release: false, envBin: '/x/node' }), '/x/node');
  assert.equal(P.chooseNode({ ...base, release: false, vendoredExists: false }), '/usr/bin/node');
  assert.throws(() => P.chooseNode({ ...base, release: false, vendoredExists: false, native: false }), /fetch-node/);
  assert.equal(P.licenseProblem({ release: true, exists: false }) !== undefined, true);
  assert.equal(P.licenseProblem({ release: false, exists: false }), undefined);
  assert.equal(P.licenseProblem({ release: true, exists: true }), undefined);
});

test('Windows 설치 전에 설치 폴더의 node.exe 를 끝내는 NSIS 훅을 건다', async () => {
  const { readFileSync } = await import('node:fs');
  const conf = JSON.parse(readFileSync(here + '../src-tauri/tauri.windows.conf.json', 'utf8'));
  const hook = conf.bundle.windows.nsis.installerHooks;
  assert.equal(hook, 'windows/hooks.nsh');
  const nsh = readFileSync(here + '../src-tauri/' + hook, 'utf8');
  assert.match(nsh, /!macro NSIS_HOOK_PREINSTALL/);
  // 설치 폴더 경로는 환경 변수로 넘겨 따옴표가 든 경로에서도 깨지지 않게 한다
  assert.match(nsh, /SetEnvironmentVariable\(t "DROIDLENS_INSTDIR", t "\$INSTDIR"\)/);
  assert.match(nsh, /\$\$env:DROIDLENS_INSTDIR/);
  assert.match(nsh, /Get-Process -Name node/);
});

test('테마·언어 설정 값 판정은 한 곳(shared)에 있다', () => {
  for (const v of ['light', 'dark', 'system']) assert.equal(S.isThemeSetting(v), true);
  for (const v of ['ko', 'en', 'system']) assert.equal(S.isLangSetting(v), true);
  for (const v of ['ko', null, 3, 'System']) assert.equal(S.isThemeSetting(v), false);
  for (const v of ['dark', null, 'jp']) assert.equal(S.isLangSetting(v), false);
});

test('sidecar 확인: ready 뒤 stdin 을 닫아도 끝나지 않으면 시간 제한으로 실패한다', async () => {
  const { spawnSync } = await import('node:child_process');
  const smoke = here + '../scripts/smoke-sidecar.mjs';
  const run = (fake) => spawnSync(process.execPath, [smoke, process.execPath, here + 'fixtures/' + fake, here + '../dist-test/smoke-home'], {
    env: { ...process.env, DROIDLENS_SMOKE_EXIT_MS: '500' }, encoding: 'utf8', timeout: 20_000,
  });
  const hang = run('sidecar-hang.mjs');
  assert.equal(hang.status, 1, hang.stderr);
  assert.match(hang.stderr, /끝나지 않았습니다/);
  const ok = run('sidecar-ok.mjs');
  assert.equal(ok.status, 0, ok.stderr);
});

// 마지막 Electron 안내판 (#190 5단계)
test('버전 비교는 앞의 v 와 - 뒤 프리릴리스를 떼고 숫자 세 자리만 본다', () => {
  assert.equal(U.newer('0.17.1', '0.17.0'), true);
  assert.equal(U.newer('0.18.0', '0.17.0'), true);
  assert.equal(U.newer('v1.0.0', '0.17.0'), true);
  assert.equal(U.newer('0.17.0', '0.17.0'), false);
  assert.equal(U.newer('0.16.9', '0.17.0'), false);
  assert.equal(U.newer('0.17.10', '0.17.9'), true);
  // 프리릴리스 경계: 같은 세 자리면 새것이 아니다
  assert.equal(U.newer('0.17.0-rc.1', '0.17.0'), false);
  assert.equal(U.newer('0.17.0', '0.17.0-rc.1'), false);
  assert.equal(U.newer('0.18.0-rc.1', '0.18.0'), false);
  assert.equal(U.newer('0.17.1-rc.1', '0.17.0'), true);
  assert.equal(U.newer('0.18.0-rc.1', '0.17.0'), true);
  assert.equal(U.newer('0.17.0.1', '0.17.0'), false);
  // 숫자가 아닌 태그는 무시한다
  assert.equal(U.newer('abc', '0.17.0'), false);
  assert.equal(U.newer('0.x.0', '0.17.0'), false);
  assert.equal(U.newer('0.18.0', 'abc'), false);
});

const plan = (o) => U.farewellPlan({ shell: 'electron', platform: 'darwin', ...o });
const page = (v) => `https://github.com/ESeungJun/droidlens/releases/tag/v${v}`;

test('안내판 상한은 Electron 마지막 minor 라인(0.17)이다', () => {
  assert.equal(U.FAREWELL_LINE, '0.17');
  // 0.17.x 핫픽스는 띠 없이 평소처럼 업데이트한다
  for (const [current, latest] of [['0.17.0', '0.17.1'], ['0.17.1', '0.17.1'], ['0.17.0', '0.17.0'], ['0.16.1', '0.17.0']]) {
    const p = plan({ current, latest });
    assert.equal(p.banner, undefined, `${current}→${latest}`);
    assert.equal(p.block, undefined, `${current}→${latest}`);
  }
});

test('Electron 에서 0.18.0 이상이 나오면 띠를 띄우고 자동 설치를 막는다', () => {
  for (const current of ['0.17.0', '0.17.1']) {
    const p = plan({ current, latest: '0.18.0' });
    assert.deepEqual(p.banner, { url: page('0.18.0'), os: 'mac' }, current);
    assert.ok(p.block, current);
  }
  assert.deepEqual(plan({ current: '0.17.0', latest: '1.0.0' }).banner, { url: page('1.0.0'), os: 'mac' });
});

test('띠는 새 버전이 있을 때(available)만 싣는다', () => {
  // 지금 버전이 더 높거나 같으면 띠가 없다
  assert.equal(plan({ current: '0.18.0', latest: '0.18.0' }).banner, undefined);
  assert.equal(plan({ current: '0.19.0', latest: '0.18.0' }).banner, undefined);
});

test('Electron Windows 는 이 버전부터 자동 설치를 하지 않고, 띠는 Windows 문구로 싣는다', () => {
  const p = U.farewellPlan({ shell: 'electron', platform: 'win32', current: '0.17.0', latest: '0.17.1' });
  assert.equal(p.banner, undefined);
  assert.ok(p.block);
  const q = U.farewellPlan({ shell: 'electron', platform: 'win32', current: '0.17.0', latest: '0.18.0' });
  assert.deepEqual(q.banner, { url: page('0.18.0'), os: 'win' });
  assert.ok(q.block);
});

test('Tauri 껍데기에서는 안내판도 상한도 걸지 않는다', () => {
  for (const platform of ['darwin', 'win32']) {
    assert.deepEqual(U.farewellPlan({ shell: 'tauri', platform, current: '0.17.0', latest: '0.18.0' }), {});
  }
});

test('띠 버튼 주소는 검증한 버전으로 직접 만들고, 형식이 다르면 최신 릴리스 페이지로 바꾼다', () => {
  assert.deepEqual(plan({ current: '0.17.0', latest: '0.18.0-rc.1' }).banner, { url: page('0.18.0-rc.1'), os: 'mac' });
  const latestPage = 'https://github.com/ESeungJun/droidlens/releases/latest';
  for (const latest of ['0.18.0/../../evil', '0.18.0-..', '0.18.0?x=1', '0.18.0#a', '0.18.0-rc/1']) {
    const b = plan({ current: '0.17.0', latest }).banner;
    if (b) assert.equal(b.url, latestPage, latest);
  }
});
