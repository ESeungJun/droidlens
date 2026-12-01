#!/usr/bin/env node
// PreToolUse(Bash) 훅 (docs/RULES.md 11번, #169).
// 기기가 둘 이상 연결돼 있으면 모든 기기에 걸리는 adb 명령을 막는다.
// - `adb forward --remove-all`·`adb reverse --remove-all`: `-s <기기>` 를 붙여도 연결된 모든 기기의 포워드를 지운다
//   (2026-11-27 #155 정리 단계에서 다른 기기의 droidlens_agent 포워드까지 지워짐)
// - `adb kill-server`: 모든 기기의 연결과 포워드가 끊긴다
// 기기 수를 모르면(adb 실패) 막는다. 입력을 못 읽으면 조용히 통과한다.
// 시험: scripts/harness/tests/adb-guard.test.sh
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';

/** 셸 명령을 ; && || | 줄바꿈으로 나눈 조각마다 낱말 목록 (따옴표는 벗긴다) */
function segments(cmd) {
  return cmd
    .split(/;|&&|\|\||\||\n/)
    .map((s) => s.trim().split(/\s+/).map((w) => w.replace(/^['"]+|['"]+$/g, '')).filter(Boolean));
}

/** 이 명령에 든 위험한 adb 명령 (없으면 undefined) */
export function dangerous(cmd) {
  for (const words of segments(cmd)) {
    const i = words.findIndex((w) => /^adb(\.exe)?$/.test(basename(w)));
    if (i < 0) continue;
    const rest = words.slice(i + 1);
    if (rest.includes('kill-server')) return 'adb kill-server';
    for (const sub of ['forward', 'reverse']) {
      const j = rest.indexOf(sub);
      if (j >= 0 && rest.slice(j + 1).includes('--remove-all')) return `adb ${sub} --remove-all`;
    }
  }
  return undefined;
}

/** 연결된 기기 수 (offline·unauthorized 포함). 모르면 undefined */
function deviceCount() {
  try {
    const out = execFileSync('adb', ['devices'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').filter((l) => /^\S+\t\S+/.test(l)).length;
  } catch {
    return undefined;
  }
}

function main(raw) {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return;
  }
  if (input?.tool_name !== 'Bash') return;
  const what = dangerous(String(input.tool_input?.command ?? ''));
  if (!what) return;
  const n = deviceCount();
  if (n !== undefined && n < 2) return;
  const why = n === undefined ? '연결된 기기 수를 알 수 없어요' : `기기가 ${n}대 연결돼 있어요`;
  const reason =
    `[adb-guard] ${why}. \`${what}\` 은 \`-s\` 를 붙여도 연결된 모든 기기에 걸려서 다른 기기의 포워드·연결까지 끊어요. ` +
    '포워드는 `adb -s <기기> forward --remove tcp:<포트>` 로 하나씩 지워요(목록: `adb -s <기기> forward --list`). docs/RULES.md 11번';
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  try {
    main(raw);
  } catch {
    // 훅이 고장 나도 작업을 막지 않는다
  }
});
