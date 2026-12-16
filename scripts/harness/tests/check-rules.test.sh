#!/bin/bash
# check-rules.sh 시험(keel #110: 템플릿에 check-rules 시험이 없어 깐 저장소도 물려받지 못했다).
# 저장소 루트에서: bash scripts/harness/tests/check-rules.test.sh · 작업 폴더는 이 폴더 안 .work (임시 폴더를 쓰지 않는다)
here="$(cd "$(dirname "$0")" && pwd)"; cr="$(dirname "$here")/check-rules.sh"
work="$here/.work/cr-$$"; rm -rf "$work"; mkdir -p "$work/docs" "$work/scripts" "$work/tests"
trap 'rm -rf "$work"' EXIT
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "실패: $1"; fi; }
run() { (cd "$work" && CHECK_RULES_DESIGN=docs/설계서.md bash "$cr" 2>&1); }
touch "$work/scripts/lint.sh" "$work/tests/lint.test.sh"
head='| 번호 | 규칙 | 출처 | 장치 | 시험 | 메모 |\n|---|---|---|---|---|---|\n'
logh='\n## 실수 기록\n| 날짜 | 실수 | 어디서 발견 | 횟수 | 표 번호 |\n|---|---|---|---|---|\n'
rules() { printf "$head%s\n$logh%s\n" "$1" "${2:-}" > "$work/docs/RULES.md"; }
ok_row='| 1 | 화면은 데이터 계층을 직접 부르지 않는다 | 설계서 S1 | `scripts/lint.sh` | `tests/lint.test.sh` | |'

rules "$ok_row"
check "장치·시험 파일이 있으면 통과" 'run >/dev/null'
rules '| 1 | 규칙 | 설계서 S1 | `scripts/nope.sh` | `tests/lint.test.sh` | |'
check "없는 장치 파일은 실패" '! run >/dev/null'
rules '| 1 | 규칙 | 설계서 S1 | `scripts/lint.sh` | | |'
check "장치에 시험이 없으면 실패" '! run >/dev/null'
rules '| 1 | 규칙 | 설계서 S1 | 글 | | |'
check "장치가 글이면 시험 없어도 통과" 'run >/dev/null'
rules "$ok_row"$'\n''| 1 | 다른 규칙 | 리뷰 | 글 | | |'
check "번호가 겹치면 실패" '! run >/dev/null'
rules "$ok_row" '| 2026-12-01 | 같은 실수 | 리뷰 | 2 | |'
check "횟수 2 인데 표 번호가 비면 실패" '! run >/dev/null'
rules "$ok_row" '| 2026-12-01 | 같은 실수 | 리뷰 | 2 | 1 |'
check "횟수 2 에 있는 표 번호면 통과" 'run >/dev/null'
rules "$ok_row" '| 2026-12-01 | 같은 실수 | 리뷰 | 2 | 9 |'
check "없는 표 번호는 실패" '! run >/dev/null'
rules "$ok_row" '| 2026-12-01 | 같은 실수 | 리뷰 | 2 | 보류: 사람 판단이 필요 |'
check "보류: 이유 면 통과" 'run >/dev/null'
rules "$ok_row" '| 2026-12-01 | 처음 실수 | 리뷰 | 1 | |'
check "횟수 1 이면 표 번호가 없어도 통과" 'run >/dev/null'
printf '## 구조 규칙\n| ID | 규칙 |\n|---|---|\n| S1 | a |\n| S2 | b |\n' > "$work/docs/설계서.md"
rules "$ok_row"
out=$(run)
check "설계서 S2 가 규칙표에 없으면 실패" '! run >/dev/null && printf "%s" "$out" | grep -q "S2"'
rules '| 1 | 규칙 | ../outside | `../x.sh` | `tests/lint.test.sh` | |'
check "저장소 밖 경로는 실패" '! run >/dev/null'

# 보류가 가리키는 이슈가 닫혔으면 경고(실패 아님, keel #126). 이슈 상태 조회는 CHECK_RULES_ISSUE_CMD 로 가짜를 끼운다
fake='case "$1" in 608) echo CLOSED ;; 7) echo OPEN ;; *) exit 1 ;; esac'
runf() { (cd "$work" && CHECK_RULES_DESIGN=docs/설계서.md CHECK_RULES_ISSUE_CMD="$fake" bash "$cr" 2>&1); }
rm -f "$work/docs/설계서.md"
rules "$ok_row" '| 2026-12-01 | 같은 실수 | 리뷰 | 2 | 보류: #608 다음 단계에서 |'
out=$(runf); code=$?
check "닫힌 이슈를 가리키는 보류는 경고" '[ "$code" = 0 ] && printf "%s" "$out" | grep -q "#608 이 닫혔어요"'
rules "$ok_row" '| 2026-12-01 | 같은 실수 | 리뷰 | 2 | 보류: #7 에서 장치화 |'
check "열린 이슈면 경고 없음" '! runf | grep -q "닫혔어요"'
rules "$ok_row" '| 2026-12-01 | 같은 실수 | 리뷰 | 2 | 보류: #99 조회 실패 |'
check "조회가 실패하면 조용히 건너뜀" 'runf >/dev/null && ! runf | grep -q "#99"'
out=$(cd "$work" && CHECK_RULES_ISSUE_CMD= bash "$cr" 2>&1)
check "조회 명령을 비우면 조회하지 않음" '! printf "%s" "$out" | grep -q "닫혔어요"'
# 2026-12-16 리뷰 재현: 보류 이슈가 많으면 하나마다 조회해 CI 가 오래 걸림 → 앞 20개까지만. 묻는 창은 띄우지 않음
cnt="$work/calls"; : > "$cnt"
fake2='echo "$1" >> "'"$cnt"'"; [ "${GH_PROMPT_DISABLED:-}" = 1 ] && echo CLOSED'
long=""; for i in $(seq 1 25); do long="$long #$((100+i))"; done
rules "$ok_row" "| 2026-12-01 | 같은 실수 | 리뷰 | 2 | 보류:$long |"
out=$(cd "$work" && CHECK_RULES_ISSUE_CMD="$fake2" bash "$cr" 2>&1)
check "이슈 조회는 앞 20개까지만" '[ "$(wc -l < "$cnt" | tr -d " ")" = 20 ]'
check "조회할 때 GH_PROMPT_DISABLED=1" '[ "$(printf "%s\n" "$out" | grep -c "닫혔어요")" = 20 ]'

echo "check-rules 시험: 통과 $pass, 실패 $fail"
[ "$fail" = 0 ]
