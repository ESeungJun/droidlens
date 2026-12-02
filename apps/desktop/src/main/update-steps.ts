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

/** codesign -dv 출력에서 서명한 팀 id. 서명이 없거나 임시(ad-hoc) 서명이면 undefined */
export function parseTeamId(dv: string): string | undefined {
  const v = /^TeamIdentifier=(.+)$/m.exec(dv)?.[1].trim();
  return v && v !== 'not set' ? v : undefined;
}

/** Apple 이 정한 팀 id 형식(영문 대문자·숫자 10자). 요구 조건 글에 들어가므로 다른 글자는 받지 않는다 */
const TEAM_ID = /^[A-Z0-9]{10}$/;

/**
 * 그 팀의 Apple Developer ID Application 인증서로 서명했다는 요구 조건 (#190 4단계).
 * `codesign --verify` 만으로는 서명이 Apple 이 발급한 인증서로 이어지는지 보지 않고, `codesign -dv` 의 TeamIdentifier 는
 * 직접 만든 인증서의 OU 로 꾸밀 수 있다. 그래서 Apple 루트(anchor apple generic), Developer ID 중간 인증서 표시(6.2.6),
 * Developer ID Application 잎 인증서 표시(6.1.13)를 함께 요구한다. 이 표시들은 Apple 만 넣을 수 있다
 */
export function developerIdRequirement(team: string): string {
  if (!TEAM_ID.test(team)) throw new Error(`팀 id 형식이 아닙니다: ${team}`);
  return (
    `anchor apple generic and certificate leaf[subject.OU] = "${team}" and ` +
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
  );
}

/** 번들이 그 팀의 Developer ID 로 올바르게 서명됐는지 보는 codesign 인자 (종료 코드 0 이면 통과) */
export function macVerifyArgs(app: string, team: string): string[] {
  return ['--verify', '--deep', '--strict', '-R', `=${developerIdRequirement(team)}`, app];
}

/**
 * 받은 mac 번들을 설치해도 되는지. 막을 이유가 있으면 그 글 (#190 4단계).
 * 체크섬은 같은 릴리스의 SHA256SUMS 와만 견주므로, 릴리스 파일을 바꿀 수 있는 사람은 체크섬도 바꿀 수 있다.
 * 그래서 지금 앱과 같은 팀의 Apple Developer ID 로 서명한 번들만 받는다(macVerifyArgs).
 * 지금 앱이 그런 서명이 아니면(개발·시험 빌드, 임시 서명) 견줄 기준이 없어 설치하지 않는다
 * - currentValid: 지금 앱이 자기 팀(current)의 Developer ID 요구 조건을 만족하는지
 * - nextValid: 받은 번들이 지금 앱 팀의 Developer ID 요구 조건을 만족하는지
 */
export function signatureProblem(o: { current?: string; currentValid: boolean; next?: string; nextValid: boolean }): string | undefined {
  if (!o.current || !o.currentValid) return '지금 앱이 Apple Developer ID 로 서명되지 않아 자동 설치를 하지 않습니다(개발·시험 빌드). 릴리스 페이지에서 받아 설치하세요';
  if (o.next !== o.current) return `받은 앱의 서명자(${o.next ?? '없음'})가 지금 앱(${o.current})과 다릅니다. 설치하지 않습니다`;
  if (!o.nextValid) return '받은 앱이 Apple 이 발급한 같은 팀의 Developer ID 서명이 아닙니다. 설치하지 않습니다';
  return undefined;
}

/** PowerShell 작은따옴표 글. PowerShell 은 ‘ ’ ‚ ‛ 도 작은따옴표로 읽으므로 모두 두 번 쓴다 */
export const psq = (s: string) => `'${s.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;

/**
 * Windows 설치 프로그램을 띄우는 명령. relaunch 는 Tauri 에서 설치가 실패했을 때 다시 띄울 지금 앱 exe
 * (Tauri NSIS 의 /R 은 성공했을 때만 다시 띄운다)
 */
export function winInstall(o: { shell: ShellKind; file: string; pids: number[]; relaunch?: string }): { cmd: string; args: string[] } {
  const pids = checkPids(o.pids);
  // 설치 파일이 실행 중인 앱 종료를 기다린다
  if (o.shell === 'electron') return { cmd: o.file, args: ['/S', '--force-run'] };
  if (!o.relaunch) throw new Error('설치가 실패했을 때 다시 띄울 앱 경로가 없습니다');
  // Tauri NSIS 는 껍데기 exe 만 끝내 준다. sidecar 의 node.exe 도 설치 폴더에 있어 끝나기 전에 덮어쓰면 설치가 실패하므로 둘 다 기다린다.
  // MCP 서버 같은 다른 node.exe 는 설치 프로그램의 훅(src-tauri/windows/hooks.nsh)이 끝낸다
  const command =
    `Wait-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue; ` +
    `$p = Start-Process -FilePath ${psq(o.file)} -ArgumentList '/S','/UPDATE','/R' -Wait -PassThru; ` +
    `if (-not $p -or $p.ExitCode -ne 0) { Start-Process -FilePath ${psq(o.relaunch)} }`;
  return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', command] };
}

/** 버전 문자열을 숫자 세 자리로 (앞의 v 와 - 뒤 프리릴리스는 뗀다). 숫자가 아니면 undefined */
function parts(v: string): number[] | undefined {
  const p = v.replace(/^v/, '').split('-')[0].split('.').slice(0, 3).map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));
  while (p.length < 3) p.push(0);
  return p.some(Number.isNaN) ? undefined : p;
}

/** 버전 a 가 b 보다 새것인지. 세 자리 숫자만 견주고, 어느 쪽이든 숫자가 아니면 새것이 아닌 것으로 본다 */
export function newer(a: string, b: string): boolean {
  const pa = parts(a);
  const pb = parts(b);
  if (!pa || !pb) return false;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
}

/**
 * 마지막 Electron 안내판 (#190 5단계). Electron 은 0.17.x 라인까지이고 Tauri 첫 버전은 0.18.0 이상이다.
 * 0.17.x 핫픽스는 평소처럼 업데이트하고, 그보다 높은 라인이 나오면 설치하지 않고 새 앱을 내려받으라는 띠를 띄운다.
 * 6단계에서 Electron 을 지우면 이 장치도 함께 지운다
 */
export const FAREWELL_LINE = '0.17';
export const FAREWELL_FALLBACK_URL = 'https://github.com/ESeungJun/droidlens/releases/latest';
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/;

export const FAREWELL_BLOCK = '새 DroidLens 는 내려받아 설치해 주세요';
export const WIN_SELF_UPDATE_OFF = 'Windows 는 이 버전부터 자동 설치를 하지 않아요. 새 DroidLens 를 내려받아 주세요';

/** Electron 껍데기에서 띠를 띄울지, 자동 설치를 막을지. Tauri 껍데기는 해당 없음 */
export function farewellPlan(o: { shell: ShellKind; platform: string; current: string; latest: string; line?: string }): {
  banner?: { url: string; os: 'win' | 'mac' };
  block?: string;
} {
  if (o.shell !== 'electron') return {};
  const beyond = newer(o.latest, `${o.line ?? FAREWELL_LINE}.999999`);
  const available = newer(o.latest, o.current);
  const url = VERSION.test(o.latest) ? `https://github.com/ESeungJun/droidlens/releases/tag/v${o.latest}` : FAREWELL_FALLBACK_URL;
  const banner = beyond && available ? { url, os: o.platform === 'win32' ? ('win' as const) : ('mac' as const) } : undefined;
  const block = beyond ? FAREWELL_BLOCK : o.platform === 'win32' ? WIN_SELF_UPDATE_OFF : undefined;
  return { ...(banner && { banner }), ...(block && { block }) };
}
