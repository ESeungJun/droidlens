#!/bin/bash
# check-drift.sh 시험(keel #108·#110). 저장소 루트에서: bash scripts/harness/tests/check-drift.test.sh
# 작업 폴더는 이 폴더 안 .work (임시 폴더를 쓰지 않는다)
here="$(cd "$(dirname "$0")" && pwd)"; cd_sh="$(dirname "$here")/check-drift.sh"
work="$here/.work/cd-$$"; rm -rf "$work"; mkdir -p "$work"
trap 'rm -rf "$work"' EXIT
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "실패: $1"; fi; }
g() { git -C "$work" -c user.name=t -c user.email=t@t -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"; }
c() { g add -A && g commit -qm "$1"; }
run() { (cd "$work" && bash "$cd_sh" "$@" 2>&1); }

g init -q -b main
mkdir -p "$work/docs" "$work/apps/desktop" "$work/scripts/harness"
echo a > "$work/docs/구현도.md"; echo a > "$work/docs/RULES.md"; echo a > "$work/apps/desktop/main.js"; echo x > "$work/scripts/harness/check.sh"
c "chore: 시작"
check "문서 뒤 변화 없으면 경고 없음" 'run | grep -q "경고 없음"'

mkdir -p "$work/apps/desktop-tauri/src"; echo b > "$work/apps/desktop-tauri/src/main.rs"; c "feat: tauri 껍데기"
out=$(run)
check "문서 뒤 새 폴더를 알림(전환 뒤 문서 밀림)" 'printf "%s" "$out" | grep -q "docs/구현도.md.*apps/desktop-tauri"'
check "폴더 목록과 Fix 사이를 띄움(keel #115)" '! printf "%s" "$out" | grep -Eq "[^ ]Fix:" && printf "%s" "$out" | grep -q "apps/desktop-tauri. Fix:"'
check "경고여도 기본은 종료 0" 'run >/dev/null'
check "--strict 면 경고가 있을 때 실패" '! run --strict >/dev/null'
echo "apps/desktop-tauri" > "$work/scripts/harness/drift.ignore"
check "drift.ignore 에 적으면 그 폴더는 알리지 않음" '! run | grep -q "desktop-tauri"'
rm "$work/scripts/harness/drift.ignore"
# 점(.)으로 시작하는 설정 폴더(.claude 등)는 새 폴더로 세지 않음(keel #122, 거의 모든 저장소에서 오탐)
mkdir -p "$work/.claude" "$work/apps/.cache"; echo x > "$work/.claude/deploy.txt"; echo x > "$work/apps/.cache/a"; c "chore: 설정"
out=$(run)
check "점으로 시작하는 폴더는 알리지 않음" '! printf "%s" "$out" | grep -Eq "\.claude|\.cache"'
echo b >> "$work/docs/구현도.md"; c "docs: 구현도에 tauri"
check "문서를 고치면 그 뒤로만 본다" '! run | grep -q "구현도.md"'

for i in 1 2 3 4 5 6 7 8 9 10 11; do echo "$i" >> "$work/apps/desktop/main.js"; c "fix: 버그 $i"; done
check "규칙표 뒤 fix 가 10개 넘으면 알림(진화 멈춤)" 'run | grep -q "fix 커밋이 11개"'
echo y >> "$work/docs/RULES.md"; c "docs(rules): 실수 기록"
check "규칙표를 고치면 셈을 새로 시작" '! run | grep -q "fix 커밋이"'

for i in 1 2 3; do echo "s$i" >> "$work/apps/desktop/main.js"; c "fix(security): 경로 $i"; done
check "같은 범위 fix 가 3번이면 알림" 'run | grep -q "fix(security) .*3번"'

echo "check-drift 시험: 통과 $pass, 실패 $fail"
[ "$fail" = 0 ]
