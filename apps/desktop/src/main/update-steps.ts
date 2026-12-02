import { resolve } from 'node:path';
import { quoteShell as shq } from '@droidlens/core';

/**
 * 업데이트 설치 단계의 순수 부분 (#190 4단계). updater.ts 가 쓰고, 두 껍데기(Electron·Tauri) 차이를 여기서 나눈다.
 * - Electron: 앱 프로세스 = 지금 프로세스. Windows 는 electron-builder NSIS(`/S --force-run`)
 * - Tauri: 앱 프로세스 = Rust 껍데기, 처리기는 sidecar(node). 둘 다 끝나야 번들·설치 폴더를 바꿀 수 있다.
 *   Windows 는 Tauri NSIS(`/S /UPDATE /R`: 조용히, 바로 가기 그대로, 끝나면 다시 실행)
 */

export type ShellKind = 'electron' | 'tauri';

function checkPids(pids: number[]): number[] {
  if (!pids.length || pids.some((p) => !Number.isSafeInteger(p) || p <= 0)) throw new Error(`기다릴 프로세스 번호가 올바르지 않습니다: ${pids.join(',')}`);
  return [...new Set(pids)];
}

/** 자원 폴더(…/DroidLens.app/Contents/Resources)에서 앱 번들 위치 */
export function macBundleOf(resources: string): string {
  return resolve(resources, '..', '..');
}

/**
 * 앱이 완전히 끝난 뒤 번들을 바꾸고 다시 여는 셸 스크립트.
 * 기존 앱을 못 옮기거나 복사에 실패해도 그 자리의 앱(새 앱 또는 되돌린 기존 앱)을 마지막에 반드시 다시 열도록 set -e 를 쓰지 않는다
 */
export function macSwapScript(o: { log: string; label: string; pids: number[]; target: string; newApp: string; dir: string }): string {
  const wait = checkPids(o.pids)
    .map((p) => `kill -0 ${p} 2>/dev/null`)
    .join(' || ');
  const old = `${o.target}.old`;
  return `#!/bin/sh
exec >>${shq(o.log)} 2>&1
echo "[$(date)]" ${shq(`DroidLens 업데이트 ${o.label}`)}
while ${wait}; do sleep 0.3; done
set -x
if mv ${shq(o.target)} ${shq(old)}; then
  if ditto ${shq(o.newApp)} ${shq(o.target)}; then
    rm -rf ${shq(old)}
  else
    rm -rf ${shq(o.target)}; mv ${shq(old)} ${shq(o.target)}
  fi
else
  echo "기존 앱을 옮기지 못해 업데이트를 건너뜁니다"
fi
xattr -dr com.apple.quarantine ${shq(o.target)} 2>/dev/null || true
open ${shq(o.target)}
rm -rf ${shq(o.dir)}
`;
}

const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Windows 설치 프로그램을 띄우는 명령 */
export function winInstall(o: { shell: ShellKind; file: string; pids: number[] }): { cmd: string; args: string[] } {
  const pids = checkPids(o.pids);
  // 설치 파일이 실행 중인 앱 종료를 기다린다
  if (o.shell === 'electron') return { cmd: o.file, args: ['/S', '--force-run'] };
  // Tauri NSIS 는 껍데기 exe 만 끝내 준다. sidecar 의 node.exe 도 설치 폴더에 있어 끝나기 전에 덮어쓰면 설치가 실패하므로 둘 다 기다린다
  const command = `Wait-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue; Start-Process -FilePath ${psq(o.file)} -ArgumentList '/S','/UPDATE','/R'`;
  return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', command] };
}
