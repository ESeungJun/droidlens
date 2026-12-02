#!/bin/bash
# 껍데기 경계 검사(docs/RULES.md 13·14번, #190). 저장소 루트에서: bash scripts/harness/check-host.sh
#   13 데스크톱 main 은 electron 을 직접 import 하지 않고 Host(host.ts)만 쓴다. 예외: 앱 입구 index.ts, Host 구현 host-electron.ts (preload 는 main 밖)
#   14 채널 목록(shared/channels.ts) = main 이 등록한 처리기(handle)·보내는 이벤트(send). 빠지거나 남는 것 0
# 주석 줄(// · *)은 보지 않는다. 채널 이름은 한 줄에 글자(' " `)로 쓴 호출만 센다(여러 줄에 걸친 호출·변수 채널은 대상 아님).
set -u
D=apps/desktop/src
bad=0
hit() { echo "[check-host] $1"; bad=$((bad + 1)); }
code_lines() { # <정규식> <폴더> : 주석이 아닌 일치 줄(파일:줄:글)
  grep -rnE --include='*.ts' --include='*.tsx' --include='*.mts' "$1" "$2" 2>/dev/null | while IFS= read -r line; do
    code="${line#*:*:}"
    case "$(printf '%s' "$code" | sed 's/^[[:space:]]*//')" in //* | \**) continue ;; esac
    printf '%s\n' "$line"
  done
}

# 13
while IFS= read -r line; do
  [ -n "$line" ] || continue
  f="${line%%:*}"
  case "$f" in "$D/main/index.ts" | "$D/main/host-electron.ts") continue ;; esac
  hit "$(printf '%s' "$line" | cut -d: -f1,2): 13 main 이 electron 을 직접 씀. Fix: host() 의 기능을 쓰고, 없으면 host.ts·host-electron.ts 에 더하세요"
done < <(code_lines "(from|import|import\(|require\()[[:space:]]*['\"]electron(/[^'\"]*)?['\"]" "$D/main")

# 14
list="$D/shared/channels.ts"
if [ ! -f "$list" ]; then
  hit "$list 이 없음: 14 채널 목록 파일이 있어야 합니다"
else
  names() { sed -n "/const $1[^=]*= \[/,/^\]/p" "$list" | grep -v '^[[:space:]]*//' | grep -oE "'[^']+'" | tr -d "'" | sort -u; }
  # 앞에 . 이 붙은 호출(ws.send 등 다른 객체)은 채널이 아니다
  used() { code_lines "(^|[^.[:alnum:]_])$1\([[:space:]]*['\"\`][A-Za-z0-9:_-]+['\"\`]" "$D/main" | grep -oE "(^|[^.[:alnum:]_])$1\([[:space:]]*['\"\`][A-Za-z0-9:_-]+['\"\`]" | sed -E "s/^.*$1\([[:space:]]*['\"\`]//;s/['\"\`]$//" | sort -u; }
  cmp_set() { # <종류> <목록> <코드>
    for n in $(comm -13 <(printf '%s\n' "$2") <(printf '%s\n' "$3")); do hit "$1 '$n' 이 코드에 있는데 $list 에 없음: 14. Fix: 목록에 넣거나 안 쓰면 지우세요"; done
    for n in $(comm -23 <(printf '%s\n' "$2") <(printf '%s\n' "$3")); do hit "$1 '$n' 이 $list 에 있는데 코드에 없음: 14. Fix: 목록에서 빼거나 처리기를 만드세요"; done
  }
  cmp_set "처리기" "$(names INVOKE_CHANNELS)" "$(used handle)"
  cmp_set "이벤트" "$(names EVENT_CHANNELS)" "$(used send)"
fi

if [ "$bad" -gt 0 ]; then
  echo "[check-host] 위반 ${bad}곳 (docs/RULES.md 13·14번)"
  exit 1
fi
echo "[check-host] 통과"
