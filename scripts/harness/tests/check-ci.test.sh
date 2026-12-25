#!/bin/bash
# check-ci.sh 시험(keel #121). 저장소 루트에서: bash scripts/harness/tests/check-ci.test.sh
# 작업 폴더는 이 폴더 안 .work (임시 폴더를 쓰지 않는다)
here="$(cd "$(dirname "$0")" && pwd)"; cc="$(dirname "$here")/check-ci.sh"
work="$here/.work/cc-$$"; rm -rf "$work"; mkdir -p "$work"
trap 'rm -rf "$work"' EXIT
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "실패: $1"; fi; }
run() { (cd "$work" && bash "$cc" 2>&1); }
reset() {
  rm -rf "$work"; mkdir -p "$work/scripts/harness/tests"
  for s in check-rules check-tokens check-ci; do echo : > "$work/scripts/harness/$s.sh"; done
  echo : > "$work/scripts/harness/tests/a.test.sh"
}
full='bash scripts/harness/check-rules.sh
bash scripts/harness/check-tokens.sh
bash scripts/harness/check-ci.sh
for t in scripts/harness/tests/*.test.sh; do bash "$t"; done'

reset
check "CI 자리가 없으면 건너뜀(통과)" 'run | grep -q "건너뛰어요"'

printf '%s\n' "$full" > "$work/scripts/ci-local.sh"
check "로컬 CI 가 다 부르면 통과" 'run >/dev/null'
# 2026-12-16 재현: Actions → 로컬로 옮기며 하네스 단계를 통째로 빠뜨림
printf 'npm test\n' > "$work/scripts/ci-local.sh"
out=$(run)
check "하네스 단계를 지운 ci-local.sh 는 실패" '! run >/dev/null'
check "빠진 검사·시험을 알려 줌" 'printf "%s" "$out" | grep -q "check-rules.sh" && printf "%s" "$out" | grep -q "tests/ 시험"'
printf '%s\n' "$full" | grep -v check-tokens > "$work/scripts/ci-local.sh"
check "검사 하나만 빠져도 실패" '! run >/dev/null && run | grep -q check-tokens.sh'
printf '%s\n' "$full" | sed 's#^bash scripts/harness/check-tokens.sh#\# bash scripts/harness/check-tokens.sh#' > "$work/scripts/ci-local.sh"
check "주석으로 막은 줄은 부른 것이 아님" '! run >/dev/null'
printf '%s\n' "$full" | grep -v check-ci > "$work/scripts/ci-local.sh"
check "자기 자신(check-ci)도 불러야 함" '! run >/dev/null'
printf '%s\n' "$full" | grep -v 'tests/' > "$work/scripts/ci-local.sh"
check "시험 폴더를 안 돌리면 실패" '! run >/dev/null'
rm "$work/scripts/harness/tests/a.test.sh"
check "시험 파일이 없으면 시험 줄은 안 봄" 'run >/dev/null'

# 2026-12-16 리뷰 재현: 검사를 반복문 글롭으로 부르면 하나씩 적지 않아도 다 부른 것
printf '%s\n' 'for s in scripts/harness/check-*.sh; do bash "$s" || exit 1; done' 'for t in scripts/harness/tests/*.test.sh; do bash "$t"; done' > "$work/scripts/ci-local.sh"
echo : > "$work/scripts/harness/tests/a.test.sh"
check "check-*.sh 글롭 반복문이면 전부 부른 것으로 봄" 'run >/dev/null'
printf '%s\n' '# for s in scripts/harness/check-*.sh; do bash "$s"; done' 'for t in scripts/harness/tests/*.test.sh; do bash "$t"; done' > "$work/scripts/ci-local.sh"
check "주석 안의 글롭은 부른 것이 아님" '! run >/dev/null'

# 공개 저장소: 워크플로 꼴
reset; mkdir -p "$work/.github/workflows"
printf 'jobs:\n  check:\n    steps:\n      - run: npm test\n' > "$work/.github/workflows/ci.yml"
check "하네스 단계가 없는 워크플로는 실패" '! run >/dev/null'
printf 'jobs:\n  check:\n    steps:\n%s\n' "$(printf '%s\n' "$full" | sed 's/^/      - run: /')" > "$work/.github/workflows/ci.yml"
check "다 부르는 워크플로는 통과" 'run >/dev/null'
printf 'on: push\n' > "$work/.github/workflows/release.yaml"
check "다른 워크플로가 더 있어도 합쳐서 봄" 'run >/dev/null'
# ci-local.sh 가 있으면 그것이 CI 자리(옛 워크플로가 남아 있어도 믿지 않음)
printf 'npm test\n' > "$work/scripts/ci-local.sh"
check "ci-local.sh 가 있으면 옛 워크플로로 통과시키지 않음" '! run >/dev/null'

# CI 가 부르는 검사 안에서 부르는 검사(check-rules.sh → check-review-criteria.sh)도 부른 것으로 본다(keel #189)
reset; printf '%s\n' "$full" > "$work/scripts/ci-local.sh"
printf 'bash "$(dirname "$0")/check-review-criteria.sh"\n' > "$work/scripts/harness/check-rules.sh"; echo : > "$work/scripts/harness/check-review-criteria.sh"
check "CI 가 부르는 검사 안에서 부르는 검사는 통과" 'run >/dev/null'
printf '# check-review-criteria.sh 는 주석\n' > "$work/scripts/harness/check-rules.sh"
check "주석으로만 적힌 호출은 부른 것이 아님" '! run >/dev/null'
echo "check-ci 시험: 통과 $pass, 실패 $fail"
[ "$fail" = 0 ]
