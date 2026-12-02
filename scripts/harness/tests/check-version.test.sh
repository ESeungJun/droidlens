#!/bin/bash
# check-version.sh 시험(docs/RULES.md 15번). 저장소 루트에서: bash scripts/harness/tests/check-version.test.sh
# 작업 폴더는 이 폴더 안 .work (임시 폴더를 쓰지 않는다)
here="$(cd "$(dirname "$0")" && pwd)"; cv="$(dirname "$here")/check-version.sh"
work="$here/.work/cv-$$"; rm -rf "$work"; mkdir -p "$work"
trap 'rm -rf "$work"' EXIT
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "실패: $1"; fi; }
run() { (cd "$work" && bash "$cv" 2>&1); }
pkg() { mkdir -p "$work/$1"; printf '{\n  "name": "x",\n  "version": "%s",\n  "private": true\n}\n' "$2" > "$work/$1/package.json"; }
tree() { # <데스크톱 버전> <Tauri 버전> <Cargo 버전>
  rm -rf "$work"; mkdir -p "$work"
  pkg . 0.16.1; pkg packages/core 0.16.1; pkg packages/mcp 0.16.1; pkg apps/desktop "$1"; pkg apps/desktop-tauri "$2"
  mkdir -p "$work/apps/desktop-tauri/src-tauri"
  printf '[package]\nname = "droidlens-tauri"\nversion = "%s"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1" }\n' "$3" > "$work/apps/desktop-tauri/src-tauri/Cargo.toml"
}

tree 0.16.1 0.16.1 0.16.1
check "버전이 모두 같으면 통과" 'run >/dev/null'

tree 0.17.0 0.16.1 0.16.1
out=$(run)
check "데스크톱만 올리면 실패" '! run >/dev/null'
check "어느 파일이 다른지 알려 줌" 'printf "%s" "$out" | grep -q "apps/desktop/package.json: 0.17.0"'

tree 0.16.1 0.16.1 0.17.0
check "Cargo.toml 만 다르면 실패" '! run >/dev/null'
# 의존성 줄의 version = "1" 은 패키지 버전이 아니다
tree 0.16.1 0.16.1 0.16.1
check "의존성 version 은 보지 않음" 'run | grep -q 통과'

echo "check-version 시험: 통과 $pass, 실패 $fail"
[ "$fail" -eq 0 ]
