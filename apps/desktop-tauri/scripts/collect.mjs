// tauri build 결과를 릴리스 파일 이름으로 모은다 (#190 4단계).
// 업데이터(updater.ts assetName)가 이 이름으로 찾으므로 Electron 때 규칙을 그대로 쓴다:
//   DroidLens-<버전>-mac-<arm64|x64>.{dmg,zip}, DroidLens-<버전>-win-<x64|arm64>.exe
// 사용: node scripts/collect.mjs <target triple> [출력 폴더, 기본 release]
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ARCH = { aarch64: 'arm64', x86_64: 'x64' };

/** target triple 별 릴리스 파일 이름. Linux 는 만들지 않는다(2026-12-01 사용자) */
export function artifactNames(version, triple) {
  const m = /^(aarch64|x86_64)-(apple-darwin|pc-windows-msvc)$/.exec(triple);
  if (!m) throw new Error(`묶지 않는 대상입니다: ${triple}`);
  const arch = ARCH[m[1]];
  const base = `DroidLens-${version}`;
  return m[2] === 'apple-darwin' ? { dmg: `${base}-mac-${arch}.dmg`, zip: `${base}-mac-${arch}.zip` } : { exe: `${base}-win-${arch}.exe` };
}

/** target triple 에 맞는 fetch-node 대상 이름 */
export function nodeTargetOf(triple) {
  const m = /^(aarch64|x86_64)-(apple-darwin|pc-windows-msvc)$/.exec(triple);
  if (!m) throw new Error(`묶지 않는 대상입니다: ${triple}`);
  return `${m[2] === 'apple-darwin' ? 'darwin' : 'win'}-${ARCH[m[1]]}`;
}

function only(dir, ext) {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)) : [];
  if (files.length !== 1) throw new Error(`${dir} 에 ${ext} 가 하나여야 합니다(찾은 것: ${files.join(', ') || '없음'})`);
  return join(dir, files[0]);
}

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const app = join(here, '..');
  const [triple, outArg] = process.argv.slice(2);
  if (!triple) throw new Error('사용: node scripts/collect.mjs <target triple> [출력 폴더]');
  const version = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).version;
  const names = artifactNames(version, triple);
  const bundle = join(app, 'src-tauri/target', triple, 'release/bundle');
  const out = outArg ?? join(app, 'release');
  mkdirSync(out, { recursive: true });
  if (names.dmg) {
    copyFileSync(only(join(bundle, 'dmg'), '.dmg'), join(out, names.dmg));
    // 업데이터가 받는 zip. ditto 로 묶어야 번들의 서명·확장 속성이 그대로 남는다
    execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', only(join(bundle, 'macos'), '.app'), join(out, names.zip)]);
  } else {
    copyFileSync(only(join(bundle, 'nsis'), '-setup.exe'), join(out, names.exe));
  }
  console.log(`모았어요: ${Object.values(names).map((n) => join(out, n)).join(', ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
