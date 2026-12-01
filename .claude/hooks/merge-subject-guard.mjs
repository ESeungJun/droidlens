#!/usr/bin/env node
// PreToolUse(Bash) 훅 (docs/RULES.md 12번, #181).
// `gh pr merge` 로 머지 커밋을 만들 때 제목이 Conventional Commits 꼴이 아니면 막는다.
// develop·master push 의 커밋 검사(.github/workflows/commit-convention.yml)가 머지 커밋 제목도 보기 때문이다
// (2026-12-01 "Merge pull request #179: …" 제목으로 develop CI 실패).
// - --squash·--rebase 는 머지 커밋을 만들지 않아 보지 않는다
// - --subject(-t) 가 없으면 GitHub 기본 제목 "Merge pull request #N from …" 이 들어가므로 막는다
// 입력을 못 읽으면 조용히 통과한다. 시험: scripts/harness/tests/merge-subject-guard.test.sh
import { basename } from 'node:path';

/** 커밋 검사와 같은 꼴 */
const CONVENTIONAL = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9._/-]+\))?!?: .+/;
const OPS = new Set([';', '&&', '||', '|', '\n']);

/** 따옴표를 지키며 셸 낱말로 나눈다. 연산자(; && || | 줄바꿈)는 따로 한 낱말 */
function words(cmd) {
  const out = [];
  let cur = '';
  let has = false;
  let q = '';
  const push = () => {
    if (has) out.push(cur);
    cur = '';
    has = false;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) {
      if (c === q) q = '';
      else if (c === '\\' && q === '"' && i + 1 < cmd.length) cur += cmd[++i];
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      has = true;
    } else if (c === '\\' && i + 1 < cmd.length) {
      cur += cmd[++i];
      has = true;
    } else if (c === ' ' || c === '\t') push();
    else if (c === ';' || c === '\n') {
      push();
      out.push(c);
    } else if ((c === '&' || c === '|') && cmd[i + 1] === c) {
      push();
      out.push(c + c);
      i++;
    } else if (c === '|') {
      push();
      out.push('|');
    } else {
      cur += c;
      has = true;
    }
  }
  push();
  return out;
}

/** 이 명령에서 막을 까닭 (없으면 undefined) */
export function problem(cmd) {
  const segs = [[]];
  for (const w of words(cmd)) (OPS.has(w) ? segs.push([]) : segs[segs.length - 1].push(w));
  for (const s of segs) {
    if (basename(s[0] ?? '') !== 'gh' || s[1] !== 'pr' || s[2] !== 'merge') continue;
    const args = s.slice(3);
    if (args.some((a) => a === '--squash' || a === '-s' || a === '--rebase' || a === '-r')) continue;
    let subject;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--subject' || args[i] === '-t') subject = args[i + 1];
      else if (args[i].startsWith('--subject=')) subject = args[i].slice('--subject='.length);
    }
    if (subject === undefined) return '머지 커밋 제목(--subject)이 없어서 GitHub 기본 제목 "Merge pull request #N from …" 이 들어가요';
    if (!CONVENTIONAL.test(subject)) return `머지 커밋 제목 "${subject}" 에 Conventional Commits 프리픽스가 없어요`;
  }
  return undefined;
}

function main(raw) {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return;
  }
  if (input?.tool_name !== 'Bash') return;
  const why = problem(String(input.tool_input?.command ?? ''));
  if (!why) return;
  const reason =
    `[merge-subject-guard] ${why}. develop·master 의 커밋 검사가 머지 커밋 제목도 봐요. ` +
    '`gh pr merge <N> --merge --subject "<type>(<범위>): <제목> (#<N>)"` 꼴로 머지해요. docs/RULES.md 12번';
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
