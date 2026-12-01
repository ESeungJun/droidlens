#!/bin/bash
# merge-subject-guard 훅 시험(docs/RULES.md 12번, #181). 저장소 루트에서: bash scripts/harness/tests/merge-subject-guard.test.sh
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../../.." && pwd)"
hook="$root/.claude/hooks/merge-subject-guard.mjs"
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "실패: $1"; fi; }
out=""
# 훅을 돌려 막았으면 0, 통과면 1
blocked() {
  local json; json=$(node -e 'process.stdout.write(JSON.stringify({tool_name:process.argv[1],tool_input:{command:process.argv[2]}}))' "${2:-Bash}" "$1")
  out=$(printf "%s" "$json" | node "$hook" 2>&1)
  printf "%s" "$out" | grep -q '"permissionDecision":"deny"'
}

# 2026-12-01 develop CI 실패: 머지 제목을 "Merge pull request #179: …" 로 지정 (96ada3c)
check "프리픽스 없는 --subject 는 막음" 'blocked "gh pr merge 179 --merge --subject \"Merge pull request #179: perf(qa): 관문 (#178)\""'
check "막을 때 고칠 꼴을 알려 줌" 'printf "%s" "$out" | grep -q "subject"'
check "--subject 없는 --merge 는 막음 (GitHub 기본 제목)" 'blocked "gh pr merge 179 --merge"'
check "-t 짧은 옵션도 봄" 'blocked "gh pr merge 179 --merge -t \"관문 고침\""'
check "--subject=값 꼴도 봄" 'blocked "gh pr merge 179 --merge --subject=\"Merge 179\""'
check "명령 사이에 끼어 있어도 봄" 'blocked "cd x && gh pr merge 179 --merge; echo done"'
check "옵션 없는 gh pr merge 도 막음 (기본이 머지 커밋)" 'blocked "gh pr merge 179"'
check "프리픽스 있는 --subject 는 통과" '! blocked "gh pr merge 179 --merge --subject \"perf(qa): 결제 창 관문 (#179)\""'
check "작은따옴표 제목도 통과" "! blocked \"gh pr merge 176 --merge --subject 'chore: release v0.16.0 (#176)'\""
check "--squash 는 PR 제목을 쓰므로 통과" '! blocked "gh pr merge 179 --squash"'
check "--rebase 는 통과" '! blocked "gh pr merge 179 --rebase"'
check "gh pr view 는 보지 않음" '! blocked "gh pr view 179"'
check "같은 글자를 echo 하는 건 통과" '! blocked "echo gh pr merge 179"'
check "Bash 가 아닌 도구는 보지 않음" '! blocked "gh pr merge 179" Write'

echo "merge-subject-guard: 통과 $pass, 실패 $fail"
[ "$fail" -eq 0 ]
