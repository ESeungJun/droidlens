// Tauri 앱에 묶을 공식 Node 실행 파일을 내려받아 SHA256 을 확인한다 (#190 4단계).
// 사용: node scripts/fetch-node.mjs [<os>-<arch>]   (예: darwin-arm64, darwin-x64, win-x64, win-arm64. 없으면 지금 기기)
//   → vendor/node/<os>-<arch>/node(.exe) + LICENSE + VERSION
// 버전과 체크섬은 여기에 고정한다. 버전을 올릴 때는 https://nodejs.org/dist/v<버전>/SHASUMS256.txt 에서 네 줄을 옮긴다
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const NODE_VERSION = '26.13.1';
/** nodejs.org SHASUMS256.txt 에서 옮긴 값 (2026-11-10 릴리스) */
export const NODE_SHA256 = {
  'darwin-arm64': 'aec2514ea1ceb2ba52455e9ec65986f6749a06dd759e5db2a72e6889668c9735',
  'darwin-x64': '82bb96078a24ca50b9c9a38f2379e6be6d87171fcd400fc14c8934b3bce96e2f',
  'win-arm64': '181ebe431b90787113a9e4fc80d38ce86d37888a353a0386de44d2872e48cb97',
  'win-x64': 'e2edda75bfb089654705cf65a13b58933bfd5f57148e8ebda916f58a2474f1f7',
};

/** 지금 기기의 대상 이름 (darwin-arm64 등). 묶는 대상이 아닌 기기면 undefined */
export function hostTarget(platform = process.platform, arch = process.arch) {
  const os = platform === 'darwin' ? 'darwin' : platform === 'win32' ? 'win' : undefined;
  const t = os && (arch === 'arm64' || arch === 'x64') ? `${os}-${arch}` : undefined;
  return t && t in NODE_SHA256 ? t : undefined;
}

/** 대상의 압축 파일 이름, 그 안의 node 실행 파일·LICENSE 위치, 꺼낸 뒤 이름 */
export function nodeArchive(target, version = NODE_VERSION) {
  if (!(target in NODE_SHA256)) throw new Error(`묶지 않는 대상입니다: ${target} (가능: ${Object.keys(NODE_SHA256).join(', ')})`);
  const dir = `node-v${version}-${target}`;
  const win = target.startsWith('win-');
  return {
    file: `${dir}.${win ? 'zip' : 'tar.gz'}`,
    url: `https://nodejs.org/dist/v${version}/${dir}.${win ? 'zip' : 'tar.gz'}`,
    member: win ? `${dir}/node.exe` : `${dir}/bin/node`,
    license: `${dir}/LICENSE`,
    out: win ? 'node.exe' : 'node',
  };
}

/** 받은 파일이 고정한 체크섬과 같은지. 다르면 던진다 */
export function verifySha256(buf, target) {
  const actual = createHash('sha256').update(buf).digest('hex');
  if (actual !== NODE_SHA256[target]) throw new Error(`Node ${target} SHA256 불일치: ${actual} != ${NODE_SHA256[target]}`);
  return actual;
}

/**
 * 압축을 풀 tar. Windows 는 시스템 tar(bsdtar)를 직접 쓴다.
 * PATH 에서 Git 의 GNU tar 가 먼저 잡히면 zip 을 못 풀고 `D:\…` 를 원격 주소로 읽는다
 */
export function tarBin(platform = process.platform, env = process.env) {
  return platform === 'win32' ? `${env.SystemRoot ?? 'C:\\Windows'}\\System32\\tar.exe` : 'tar';
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const target = process.argv[2] ?? hostTarget();
  if (!target) throw new Error('대상을 알 수 없습니다. darwin-arm64·darwin-x64·win-x64·win-arm64 중 하나를 주세요');
  const a = nodeArchive(target);
  const outDir = join(root, 'vendor', 'node', target);
  const out = join(outDir, a.out);
  if (existsSync(out) && existsSync(join(outDir, 'VERSION')) && readFileSync(join(outDir, 'VERSION'), 'utf8').trim() === NODE_VERSION) {
    console.log(`node v${NODE_VERSION} ${target} 이미 있음`);
    return;
  }
  const res = await fetch(a.url, { signal: AbortSignal.timeout(5 * 60_000) });
  if (!res.ok) throw new Error(`${a.url} (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const sum = verifySha256(buf, target);
  // 확인한 압축 파일만 푼다. tar(bsdtar)는 mac·Windows 러너 모두 zip 도 푼다
  mkdirSync(join(root, 'vendor'), { recursive: true });
  const work = mkdtempSync(join(root, 'vendor', '.node-'));
  try {
    const archive = join(work, a.file);
    writeFileSync(archive, buf);
    execFileSync(tarBin(), ['-xf', archive, '-C', work, a.member, a.license], { stdio: 'inherit' });
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    copyFileSync(join(work, a.member), out);
    copyFileSync(join(work, a.license), join(outDir, 'LICENSE'));
    if (!target.startsWith('win-')) chmodSync(out, 0o755);
    writeFileSync(join(outDir, 'VERSION'), `${NODE_VERSION}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  console.log(`node v${NODE_VERSION} ${target} 저장 (${buf.length}B, sha256 ${sum.slice(0, 12)}…) → ${out}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
