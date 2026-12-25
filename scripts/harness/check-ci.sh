#!/bin/bash
# CI 자리가 하네스 검사를 다 부르는지 본다(keel #121). 저장소 루트에서: bash scripts/harness/check-ci.sh
#   CI 자리: scripts/ci-local.sh 가 있으면 그것(비공개, 전역 pre-push 가 돌림), 없으면 .github/workflows/*.yml·*.yaml(공개).
#   부르는지 보는 것: scripts/harness/check-*.sh 전부(이 파일 포함. 이 줄이 빠지면 다음 이전 때 아무도 못 잡는다.
#                     `for s in scripts/harness/check-*.sh` 반복문이 있으면 전부 부른 것으로 본다)와,
#                     scripts/harness/tests/*.test.sh 가 있으면 그 폴더를 도는 줄.
#   주석(# 로 시작하는 줄, 공백 뒤 # 부터)은 부른 것으로 치지 않는다.
# 왜: 2026-12-16 전수검사에서 두 저장소가 CI 를 Actions → 로컬로 옮기며 하네스 단계를 통째로 빠뜨렸는데,
#     로컬 CI 는 통과로 남아 머지 관문이 믿었다.
# CI 자리가 없으면 건너뛴다(종료 0). 빠진 것이 있으면 Fix 와 함께 1로 끝난다. code-harness 스킬이 깔고 CI 가 돌린다.
harness="scripts/harness"
if [ -f scripts/ci-local.sh ]; then
  where="scripts/ci-local.sh"; set -- scripts/ci-local.sh
else
  set --
  for f in .github/workflows/*.yml .github/workflows/*.yaml; do [ -f "$f" ] && set -- "$@" "$f"; done
  where=".github/workflows/"
fi
[ $# -gt 0 ] || { echo "[check-ci] CI 자리(scripts/ci-local.sh, .github/workflows/*.yml)가 없어 건너뛰어요"; exit 0; }

body=$(sed -e 's/\r$//' -e 's/^[[:space:]]*#.*//' -e 's/[[:space:]]#.*//' "$@")
fail=0
# 반복문 글롭(for s in scripts/harness/check-*.sh; do …)으로 부르면 지금·앞으로 생길 검사를 다 부른 것으로 본다
glob=0
printf '%s\n' "$body" | grep -Eq "for[[:space:]].*[[:space:]]in[[:space:]].*$harness/check-[*][.]sh" && glob=1
# CI 가 부르는 다른 하네스 검사가 그 안에서 부르는 검사(check-rules.sh → check-review-criteria.sh 처럼)도 부른 것으로 본다(한 단계만)
called_inside() {
  local s="$1" o n
  n=$(basename "$s")
  for o in "$harness"/check-*.sh; do
    [ "$o" = "$s" ] || [ ! -f "$o" ] && continue
    printf '%s\n' "$body" | grep -qF "$o" || continue
    sed -e 's/^[[:space:]]*#.*//' -e 's/[[:space:]]#.*//' "$o" | grep -qF "$n" && return 0
  done
  return 1
}
for s in "$harness"/check-*.sh; do
  [ "$glob" = 1 ] && break
  [ -f "$s" ] || continue
  called_inside "$s" && continue
  printf '%s\n' "$body" | grep -qF "$s" \
    || { echo "[check-ci] $where 가 $s 를 부르지 않아요. Fix: CI 에 'bash $s' 단계를 더하세요(CI 를 옮겼으면 옛 자리의 하네스 단계를 다 옮기세요)."; fail=1; }
done
if ls "$harness"/tests/*.test.sh >/dev/null 2>&1; then
  printf '%s\n' "$body" | grep -qF "$harness/tests/" \
    || { echo "[check-ci] $where 가 $harness/tests/ 시험을 돌리지 않아요. Fix: 'for t in $harness/tests/*.test.sh; do bash \"\$t\" || exit 1; done' 단계를 더하세요."; fail=1; }
fi
[ "$fail" = 0 ] && echo "[check-ci] $where 가 하네스 검사·시험을 다 불러요"
exit $fail
