#!/bin/bash
# deps.sh 시험(keel #125). 저장소 루트에서: bash scripts/harness/tests/deps.test.sh
# 작업 폴더는 이 폴더 안 .work (임시 폴더를 쓰지 않는다). 설치 명령은 로그 한 줄을 남기는 가짜다.
here="$(cd "$(dirname "$0")" && pwd)"; ds="$(dirname "$here")/deps.sh"
work="$here/.work/dp-$$"; rm -rf "$work"; mkdir -p "$work"
trap 'rm -rf "$work"' EXIT
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "실패: $1"; fi; }
git -C "$work" init -q
echo "a 1" > "$work/app.lock"
inst() { (cd "$work" && bash "$ds" "$@" app.lock sh -c 'echo x >> install.log' 2>&1); }
n() { [ -f "$work/install.log" ] && wc -l < "$work/install.log" | tr -d ' ' || echo 0; }

out=$(inst)
check "기록이 없으면 설치" '[ "$(n)" = 1 ]'
check "기록은 저장소 밖 git 폴더에(작업 트리에 안 남음)" '[ -z "$(git -C "$work" status --porcelain --ignored | grep -v -e install.log -e app.lock)" ] && ls "$(git -C "$work" rev-parse --absolute-git-dir)/ci-local/" | grep -q "^deps-"'
inst >/dev/null
check "잠금 파일이 같으면 건너뜀" '[ "$(n)" = 1 ]'
check "건너뛸 때 알려 줌" 'inst | grep -q "건너뛰어요"'
echo "a 2" > "$work/app.lock"; inst >/dev/null
check "잠금 파일이 바뀌면 설치" '[ "$(n)" = 2 ]'
inst >/dev/null
check "바뀐 뒤 한 번 깔면 다시 건너뜀" '[ "$(n)" = 2 ]'
# 2026-12-16 재현: 설치가 실패했는데 새 해시를 남겨 다음에 건너뜀
echo "a 3" > "$work/app.lock"
out=$(cd "$work" && bash "$ds" app.lock sh -c 'exit 7' 2>&1); code=$?
check "설치 실패는 그 종료 코드로 끝남" '[ "$code" = 7 ]'
inst >/dev/null
check "설치가 실패하면 기록하지 않음(다음에 다시 설치)" '[ "$(n)" = 3 ]'
DEPS_FORCE=1 inst >/dev/null
check "DEPS_FORCE=1 이면 같아도 설치" '[ "$(n)" = 4 ]'
inst --needs deps_dir >/dev/null
check "--needs 폴더가 없으면 같아도 설치" '[ "$(n)" = 5 ]'
mkdir -p "$work/deps_dir"; inst --needs deps_dir >/dev/null
check "--needs 폴더가 있으면 건너뜀" '[ "$(n)" = 5 ]'
check "잠금 파일이 없으면 2로 끝남" '(cd "$work" && bash "$ds" none.lock true >/dev/null 2>&1); [ $? = 2 ]'
check "설치 명령이 없으면 2로 끝남" '(cd "$work" && bash "$ds" app.lock >/dev/null 2>&1); [ $? = 2 ]'
mkdir -p "$work/sub"; echo z > "$work/sub/app.lock"
(cd "$work" && bash "$ds" sub/app.lock sh -c 'echo y >> install.log' >/dev/null 2>&1)
check "잠금 파일 경로마다 기록이 따로" '[ "$(n)" = 6 ]'
# 2026-12-16 리뷰 재현: 설치 명령이 잠금 파일을 고쳐 쓰면 설치 전 해시를 남겨 다음에 또 설치했다
echo "b 1" > "$work/app.lock"
rw() { (cd "$work" && bash "$ds" app.lock sh -c 'echo x >> install.log; echo "b 1 정리됨" > app.lock' >/dev/null 2>&1); }
rw; rw
check "설치가 잠금 파일을 고쳐 써도 다음엔 건너뜀(설치 뒤 해시를 기록)" '[ "$(n)" = 7 ]'

echo "deps 시험: 통과 $pass, 실패 $fail"
[ "$fail" = 0 ]
