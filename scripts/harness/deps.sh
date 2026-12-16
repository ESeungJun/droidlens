#!/bin/bash
# 의존성 설치 도우미(keel #125). 로컬 CI(scripts/ci-local.sh)에서 잠금 파일이 바뀌었을 때만 설치 명령을 돌린다.
#   bash scripts/harness/deps.sh [--needs <폴더>] <잠금 파일> <설치 명령…>
#   - 잠금 파일 해시가 기록과 다르거나 기록이 없으면 무조건 설치 명령을 돌린다(이미 깔린 것처럼 보여도 건너뛰지 않는다).
#   - 설치가 성공했을 때만, 설치가 끝난 뒤의 잠금 파일 해시를 기록한다. 실패하면 그 종료 코드로 끝나고, 다음에 다시 설치한다.
#   - --needs <폴더>: 그 폴더(의존성이 깔리는 자리)가 없으면 해시가 같아도 설치한다. DEPS_FORCE=1 이면 늘 설치한다.
# 설치 명령은 저장소가 정해 넘긴다(이 파일은 어떤 패키지 도구도 모른다).
# 기록 자리: 이 작업 트리의 git 폴더 안 ci-local/deps-<잠금 파일 경로 해시>.
#   작업 트리에 파일을 남기지 않고, 의존성 폴더를 지우면 기록도 함께 사라지는 꼴(폴더 안 기록)이 아니어서 --needs 로 따로 본다.
#   worktree 마다 의존성 폴더가 따로라 공유 git 폴더(common dir)가 아니라 그 worktree 의 git 폴더에 둔다.
#   git 저장소가 아니면 기록 없이 매번 설치한다.
# 왜: 2026-12-16 리뷰에서 네 저장소의 손으로 쓴 설치 함수가 잠금 파일이 바뀌어도 "이미 깔림" 검사만 보고 건너뛰면서
#     새 해시를 기록해, 바뀐 의존성이 끝내 깔리지 않았다.
needs=""
[ "${1:-}" = --needs ] && { needs="${2:-}"; shift 2 || true; }
lock="${1:-}"; [ $# -gt 0 ] && shift
[ -n "$lock" ] && [ $# -gt 0 ] || { echo "사용: deps.sh [--needs <폴더>] <잠금 파일> <설치 명령…>" >&2; exit 2; }
[ -f "$lock" ] || { echo "[deps] 잠금 파일 $lock 이 없어요. Fix: 저장소 루트 기준 경로를 넘기세요." >&2; exit 2; }

sum=$(git hash-object -- "$lock" 2>/dev/null) || sum=""
rec=""
if gd=$(git rev-parse --absolute-git-dir 2>/dev/null) && [ -n "$sum" ]; then
  key=$(printf '%s' "$(cd "$(dirname "$lock")" && pwd -P)/$(basename "$lock")" | git hash-object --stdin | cut -c1-12)
  rec="$gd/ci-local/deps-$key"
fi

why=""
if [ -z "$rec" ]; then why="기록할 git 폴더가 없음"
elif [ "${DEPS_FORCE:-}" = 1 ]; then why="DEPS_FORCE=1"
elif [ ! -f "$rec" ]; then why="기록 없음"
elif [ "$(cat "$rec" 2>/dev/null)" != "$sum" ]; then why="$lock 이 바뀜"
elif [ -n "$needs" ] && [ ! -d "$needs" ]; then why="$needs 가 없음"
fi
[ -n "$why" ] || { echo "[deps] $lock 그대로라 설치를 건너뛰어요"; exit 0; }

echo "[deps] 설치($why): $*"
"$@"; code=$?
if [ "$code" != 0 ]; then
  echo "[deps] 설치가 실패했어요(종료 $code). 기록하지 않아요 — 다음에 다시 설치해요." >&2
  exit "$code"
fi
# 설치 명령이 잠금 파일을 고쳐 쓰기도 해서(정리·갱신) 설치가 끝난 뒤 다시 계산한 해시를 남긴다
[ -n "$rec" ] && sum=$(git hash-object -- "$lock" 2>/dev/null) && [ -n "$sum" ] && mkdir -p "$(dirname "$rec")" && printf '%s\n' "$sum" > "$rec"
exit 0
