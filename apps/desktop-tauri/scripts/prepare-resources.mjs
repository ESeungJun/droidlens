// Tauri 앱에 묶을 자원을 dist-res·dist-bin 에 모은다 (#190). 배치는 Electron 의 electron-builder.yml extraResources 와 같다.
//   dist-res/mcp/droidlens-mcp.mjs        ← packages/mcp/dist
//   dist-res/agent/droidlens-agent.apk    ← android/agent 릴리스 빌드
//   dist-res/scrcpy/{scrcpy-server,NOTICE.txt,VERSION} ← vendor/scrcpy
//   dist-res/agents/*.md                  ← agents
//   dist-bin/node                         ← 공식 Node 실행 파일(DROIDLENS_NODE_BIN, 없으면 지금 node)
// --stub: 자원 없이 빈 자리만 만든다(cargo clippy·test 처럼 묶지 않는 빌드용)
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..');
const root = join(app, '../..');
const res = join(app, 'dist-res');
const bin = join(app, 'dist-bin');
const stub = process.argv.includes('--stub');

rmSync(res, { recursive: true, force: true });
rmSync(bin, { recursive: true, force: true });
for (const d of ['mcp', 'agent', 'scrcpy', 'agents']) mkdirSync(join(res, d), { recursive: true });
mkdirSync(bin, { recursive: true });

if (stub) {
  writeFileSync(join(bin, 'node'), '');
  // 번들한 sidecar 가 아직 없으면 빈 자리(cargo 가 자원 경로가 있는지만 본다)
  mkdirSync(join(app, 'dist-sidecar'), { recursive: true });
  if (!existsSync(join(app, 'dist-sidecar/sidecar.mjs'))) writeFileSync(join(app, 'dist-sidecar/sidecar.mjs'), '');
  console.log('빈 자리만 만들었어요(--stub)');
  process.exit(0);
}

const missing = [];
function copy(from, to, required = true) {
  if (!existsSync(from)) {
    if (required) missing.push(from);
    else console.warn(`없어서 건너뜀: ${from}`);
    return;
  }
  copyFileSync(from, to);
}

copy(join(root, 'packages/mcp/dist/droidlens-mcp.mjs'), join(res, 'mcp/droidlens-mcp.mjs'));
// 에이전트 APK 는 Android SDK 가 있어야 만들어진다. 없으면 앱은 뜨지만 에이전트 설치를 건너뛴다(Electron 과 같음)
copy(join(root, 'android/agent/build/outputs/apk/release/agent-release.apk'), join(res, 'agent/droidlens-agent.apk'), false);
for (const f of ['scrcpy-server', 'NOTICE.txt', 'VERSION']) copy(join(root, 'vendor/scrcpy', f), join(res, 'scrcpy', f));
for (const f of readdirSync(join(root, 'agents')).filter((f) => f.endsWith('.md'))) copy(join(root, 'agents', f), join(res, 'agents', f));

const node = process.env.DROIDLENS_NODE_BIN || process.execPath;
copy(node, join(bin, 'node'));
if (missing.length) {
  console.error(`필요한 자원이 없어요(pnpm build·pnpm fetch:scrcpy 를 먼저 돌려 주세요):\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
chmodSync(join(bin, 'node'), 0o755);
// 패키지 관리자(Homebrew 등)로 깐 node 는 다른 동적 라이브러리를 찾아 다른 맥에서 뜨지 않는다. 공식 바이너리만 묶는다
if (process.platform === 'darwin') {
  const libs = execFileSync('otool', ['-L', join(bin, 'node')], { encoding: 'utf8' });
  const bad = libs.split('\n').slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith('/usr/lib/') && !l.startsWith('/System/'));
  if (bad.length) {
    console.error(`이 node 는 시스템 밖 라이브러리를 씁니다. nodejs.org 공식 바이너리를 DROIDLENS_NODE_BIN 으로 주세요:\n  ${bad.join('\n  ')}`);
    process.exit(1);
  }
}
// 묶은 앱은 sidecar 를 --disable-sigusr1 로 띄운다(sidecar.rs). 이 옵션을 모르는 node(22.14 미만)는 뜨지 않으므로 미리 거른다
try {
  execFileSync(join(bin, 'node'), ['--disable-sigusr1', '-e', ''], { stdio: 'ignore' });
} catch {
  console.error(`이 node 는 --disable-sigusr1 을 모릅니다. Node 22.14 이상을 DROIDLENS_NODE_BIN 으로 주세요: ${node}`);
  process.exit(1);
}
console.log(`자원을 모았어요: ${res}, node: ${node}`);
