#!/bin/bash
# 진화·문서 신선도 경고(keel #108·#110). 저장소 루트에서: bash scripts/harness/check-drift.sh [--strict]
#   1. 문서(구현도·기능지도·도구·시나리오·설계서)를 마지막으로 고친 뒤 새 폴더가 생겼는가 → 큰 전환 뒤 문서가 밀렸을 수 있다
#   2. 규칙표·하네스(docs/RULES.md, scripts/harness/)를 마지막으로 고친 뒤 fix 커밋이 DRIFT_FIX_LIMIT(기본 10)개 넘게 쌓였는가
#      → "실수 → 장치" 고리가 멈췄을 수 있다. 실수 기록을 점검한다(mistake-guard)
#   3. 그 fix 커밋 중 같은 범위(fix(security) 등)가 DRIFT_SCOPE_LIMIT(기본 3)번 이상 나왔는가 → 실수 기록·장치 후보
#   4·5·6(keel #154): 시나리오·확인 스크립트가 없는 기능, 시나리오 뒤 feat 커밋 DRIFT_QA_FEAT_LIMIT(기본 5)개 이상,
#     docs/리뷰기준.md 뒤 fix 커밋 누적, docs/도구.md 의 긴 칸(DRIFT_TOOL_CELL 바이트, 기본 600 = 한글 약 200자)이 저장소 스킬을 가리키지 않음
# 왜: 2026-12-14 세 저장소 점검에서 큰 전환(앱 껍데기 교체, 1.x→2.0 재작성, CI 이전) 뒤 문서가 밀리고, 실수 기록이 0줄인 채 멈춘 것을
#     check-rules·check-map 이 못 잡았다(둘은 파일이 있는지만 본다).
# 경고만 한다(종료 0). --strict 면 경고가 있을 때 1. git 저장소가 아니면 아무것도 안 한다.
# 점(.)으로 시작하는 폴더는 늘 건너뛴다. 무시할 폴더: scripts/harness/drift.ignore 에 한 줄에 하나(glob, 예: examples/*). macOS bash 3.2 에서도 돈다.
strict=0; [ "${1:-}" = "--strict" ] && strict=1
set -f   # git 출력(PR 이 넣은 이름·커밋 제목)을 for 로 돌릴 때 glob 으로 펼치지 않는다(2026-12-14 보안 리뷰)
IFS=$'\n'   # 공백 든 폴더 이름도 한 덩어리로
gq() { git -c core.quotePath=false "$@"; }   # 한글 폴더 이름이 "\355…" 로 바뀌어 빠지지 않게
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0
cd "$(git rev-parse --show-toplevel)" || exit 0   # 하위 폴더에서 돌려도 경로·drift.ignore 가 맞게
docs="${DRIFT_DOCS:-docs/구현도.md docs/기능지도.md docs/도구.md docs/시나리오.md docs/설계서.md}"
fix_limit="${DRIFT_FIX_LIMIT:-10}"; scope_limit="${DRIFT_SCOPE_LIMIT:-3}"
ignore_file="scripts/harness/drift.ignore"
warn=0
say() { echo "[check-drift] $*"; warn=1; }
ignored() {
  # 점(.)으로 시작하는 폴더(.claude·.github·.work 등 설정·작업 자리)는 구조 전환이 아니다(keel #122)
  case "$1" in .*|*/.*|docs|docs/*|node_modules|*/node_modules|*/tests|*/test|*/__pycache__) return 0 ;; esac
  [ -f "$ignore_file" ] || return 1
  local g
  while IFS= read -r g || [ -n "$g" ]; do
    g="${g%%#*}"; g="${g%"${g##*[![:space:]]}"}"; [ -n "$g" ] || continue
    case "$1" in $g) return 0 ;; esac
  done < "$ignore_file"
  return 1
}

# 1. 문서 이후 새 폴더(최상위와 그 바로 아래 한 단계). 새 최상위 폴더가 있으면 그 아래는 따로 적지 않는다.
for d in $(printf '%s\n' $docs | tr ' ' '\n'); do
  [ -f "$d" ] || continue
  c=$(git log -1 --format=%H -- "$d" 2>/dev/null); [ -n "$c" ] || continue
  when=$(git log -1 --format=%cd --date=short "$c")
  new=""
  for p in $(gq log --diff-filter=A --name-only --format= "$c"..HEAD 2>/dev/null \
             | awk -F/ 'NF>1 {print $1} NF>2 {print $1"/"$2}' | sort -u); do
    [ -d "$p" ] || continue
    ignored "$p" && continue
    git cat-file -e "$c:$p" 2>/dev/null && continue
    case "|$new|" in *"|${p%%/*}|"*) continue ;; esac
    new="${new:+$new|}$p"
  done
  new="${new# }"
  [ -n "$new" ] && say "$d 를 마지막으로 고친 뒤($when) 새 폴더가 생겼어요: $(printf '%s' "$new" | tr '|' '\n' | head -5 | paste -sd' ' -). Fix: 그 폴더가 구조·기능·도구를 바꿨으면 문서에 반영하세요. 관계없으면 $ignore_file 에 적으세요."
done

# 2·3. 규칙표·하네스 이후 fix 커밋
base=$(git log -1 --format=%H -- docs/RULES.md scripts/harness 2>/dev/null)
if [ -n "$base" ]; then
  fixes=$(git log --no-merges --format=%s "$base"..HEAD 2>/dev/null | grep -E '^fix(\(|!|:)' || true)
  n=$(printf '%s' "$fixes" | grep -c . || true)
  when=$(git log -1 --format=%cd --date=short "$base")
  [ "${n:-0}" -gt "$fix_limit" ] && say "규칙표·하네스를 마지막으로 고친 뒤($when) fix 커밋이 ${n}개 쌓였어요. Fix: 그중 두 번 나온 실수가 있으면 mistake-guard 로 docs/RULES.md 실수 기록에 적고 장치로 옮기세요."
  for s in $(printf '%s\n' "$fixes" | sed -nE 's/^fix\(([^)]+)\).*/\1/p' | sort | uniq -c | awk -v l="$scope_limit" '$1>=l {print $2"="$1}'); do
    say "fix(${s%=*}) 가 규칙표·하네스를 고친 뒤 ${s#*=}번 나왔어요. Fix: 같은 꼴이면 실수 기록에 적고 장치(시험·검사) 후보로 보세요."
  done
fi

# 4. QA 가 기능을 따라오는지(keel #154): 시나리오도 확인 스크립트도 없는 기능, 시나리오를 고친 뒤 쌓인 feat 커밋
map="docs/기능지도.md"; sc_doc="docs/시나리오.md"; qa_limit="${DRIFT_QA_FEAT_LIMIT:-5}"
if [ -f "$map" ]; then
  bare=$(awk -F'|' '/^```/{f=1-f;next} !f && $2 ~ /^ *F[0-9]+ *$/ {sc=$6; v=$7; gsub(/ /,"",$2); if (sc !~ /SC-[0-9]+/ && v ~ /^ *손 *$/) print $2}' "$map" | paste -sd' ' -)
  [ -n "$bare" ] && say "시나리오도 확인 스크립트도 없는 기능이 있어요: $bare. Fix: qa-check 로 docs/시나리오.md 에 흐름(SC)을 더하거나 scripts/verify/ 에 확인 스크립트를 만들고 지도에 적으세요."
fi
if [ -f "$sc_doc" ]; then
  c=$(git log -1 --format=%H -- "$sc_doc" 2>/dev/null)
  if [ -n "$c" ]; then
    n=$(git log --no-merges --format=%s "$c"..HEAD 2>/dev/null | grep -cE '^feat(\(|!|:)' || true)
    when=$(git log -1 --format=%cd --date=short "$c")
    [ "${n:-0}" -ge "$qa_limit" ] && say "$sc_doc 를 마지막으로 고친 뒤($when) feat 커밋이 ${n}개 쌓였어요. Fix: 새 기능의 흐름을 시나리오에 더하세요(QA 가 기능을 못 따라오고 있어요)."
  fi
fi

# 5. 리뷰 기준이 자라는지(keel #154): docs/리뷰기준.md 를 고친 뒤 fix 커밋이 쌓였는가
rv="docs/리뷰기준.md"
if [ -f "$rv" ]; then
  c=$(git log -1 --format=%H -- "$rv" 2>/dev/null)
  if [ -n "$c" ]; then
    n=$(git log --no-merges --format=%s "$c"..HEAD 2>/dev/null | grep -cE '^fix(\(|!|:)' || true)
    when=$(git log -1 --format=%cd --date=short "$c")
    [ "${n:-0}" -gt "$fix_limit" ] && say "$rv 를 마지막으로 고친 뒤($when) fix 커밋이 ${n}개 쌓였어요. Fix: 리뷰에서 이 저장소에만 있는 실수를 잡았으면 '꼭 보는 곳' 에 한 줄씩 더하세요."
  fi
fi

# 6. 반복 절차를 저장소 스킬로 묶을 후보(keel #154): docs/도구.md 표 칸이 길고 저장소 스킬을 가리키지 않음
tools="docs/도구.md"; cell_limit="${DRIFT_TOOL_CELL:-600}"   # 바이트(LC_ALL=C 로 어느 awk 든 바이트로 셈). 한글 약 200자
if [ -f "$tools" ]; then
  long=$(LC_ALL=C awk -F'|' -v l="$cell_limit" '/^```/{f=1-f;next} !f && NF>3 && $0 !~ /^\|[- |:]+\|$/ && $0 !~ /\.claude\/skills\// {
           for (i=3;i<NF;i++) if (length($i) > l) { s=$2; gsub(/^ +| +$/,"",s); print s; break } }' "$tools" | head -5 | paste -sd',' -)
  [ -n "$long" ] && say "$tools 에서 칸이 긴 상황이 있어요: $long. Fix: 같은 절차를 손으로 두 번 넘게 따라 했으면 .claude/skills/<이름>/SKILL.md 로 묶고 그 칸에 스킬을 가리키세요(근거·이력은 $tools 에 둠)."
fi
[ "$warn" = 0 ] && echo "[check-drift] 경고 없음"
[ "$strict" = 1 ] && exit $warn
exit 0
