#!/bin/bash
# 하드코딩한 색 검사. 저장소 루트에서 실행한다: bash scripts/harness/check-tokens.sh [예외 파일]
#   기존 저장소에 처음 붙일 때: bash scripts/harness/check-tokens.sh --baseline [예외 파일]
#     지금 위반이 있는 파일을 예외 파일 끝에 `경로  # 기준선 날짜, n곳` 으로 더하고 0으로 끝난다(이미 예외인 파일은 건너뜀).
#   찾는 것: #rgb·#rrggbb·#rrggbbaa, rgb()·rgba()·hsl()·hsla()(숫자 값), Color(0x…) (웹·Android·iOS 코드와 스타일 파일)
#   안 찾는 것: 주석(// …, /* … */, html·xml·vue·svelte 의 <!-- … -->), 토큰을 쓴 hsl(var(--…)), svg 자산, 심볼릭 링크,
#     스타일 파일(css·scss·sass·less·html·xml·vue·svelte)의 CSS 사용자 정의 속성 정의 `--이름: 값`(토큰을 정의하는 자리, keel #130.
#     끝나는 자리는 아래 uncomment 주석)
#   예외: scripts/harness/tokens.allow 에 한 줄에 경로 하나(글롭 가능). 토큰 파일과 기준선(기존 위반)을 적는다.
#         형식: `src/styles/tokens.css  # 토큰 원본` / `src/old/*.tsx  # 기준선, 이슈 #12`
#   상한(keel #125): 이유 칸에 `n곳` 이 있으면(--baseline 이 적는 꼴) 그 줄에 맞는 파일들의 색 수가 n 을 넘을 때 실패하고,
#         n 보다 적으면 통과하면서 상한을 줄이라고 알린다. `n곳` 이 없는 줄(토큰 원본 등)은 예전처럼 파일째 예외다.
# git 저장소면 추적 중인 파일만, 아니면 node_modules·dist·build 를 뺀 전체를 본다.
# 실패하면 위치 + Fix 를 출력하고 1로 끝난다. code-harness 스킬이 깔고 CI 가 돌린다(docs/RULES.md 2번).
baseline=0; [ "$1" = --baseline ] && { baseline=1; shift; }
allow="${1:-scripts/harness/tokens.allow}"
style='css|scss|sass|less|html|xml'
code='ts|tsx|js|jsx|mjs|cjs|vue|svelte|kt|kts|java|swift|dart'
hex='#([0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3,4})([^0-9A-Za-z_-]|$)'
fn='(rgba?|hsla?)\([[:space:]]*[0-9.]|Color\(0x[0-9A-Fa-f]{6,8}'
# 스타일 파일은 #hex 를 다 잡는다. 코드 파일은 값 자리(따옴표·백틱·콜론·괄호·쉼표·[·solid 뒤)만 잡는다.
# 주석 밖의 "이슈 #123" 을 색으로 보지 않게. [ 는 Tailwind 임의값 bg-[#1a2b3c].
pat_style="(^|[^A-Za-z0-9_&])$hex|$fn"
pat_code="([\"'\`:(,[]|solid|dashed|dotted)[[:space:]]*$hex|$fn"
# 줄 수는 그대로 두고 주석만 비운다(줄 번호가 맞게).
#   /* … */ 는 여러 줄에 걸쳐도 지운다. html·xml·vue·svelte 는 <!-- … --> 도 같은 방식으로 지운다(keel #130).
#   // 는 줄 처음이나 공백 뒤이고 앞의 따옴표 짝이 맞을 때만(문자열 안 " // " 와 http:// 는 남긴다).
#   스타일 파일은 CSS 사용자 정의 속성 정의(줄 처음·공백·{·;·따옴표 뒤의 `--이름: 값`)를 지운다.
#     토큰을 정의하는 자리라 색이 있어도 세지 않는다. var(--x) 처럼 쓰는 곳과 .btn--primary:hover 같은 선택자는 남는다.
#     값은 ; } 에서 끝나고, 괄호 밖이면 " ' < > 에서도 끝난다(html style="…" 속성 끝). 괄호 안 따옴표 문자열
#     (url("data:…;…")) 과 괄호 안 ; 는 건너뛴다. } 는 늘 끝.
#     css·scss·less 는 값이 줄을 넘으면 ; } 까지 다음 줄도 지운다. sass 는 괄호가 안 닫혔을 때만 잇고, html 등은 잇지 않는다.
#   2만 자 넘는 줄(번들·압축 파일)은 정의 지우기·// 검사를 하지 않고 줄째 검사한다(제곱 시간 방지).
#   ./ 는 - 로 시작하는 파일 이름 대비.
uncomment() {
  local h=0 d=0 ml=0
  [[ "$1" =~ \.(html|xml|vue|svelte)$ ]] && h=1
  [[ "$1" =~ \.($style|vue|svelte)$ ]] && d=1
  [[ "$1" =~ \.(css|scss|less)$ ]] && ml=1
  [[ "$1" =~ \.sass$ ]] && ml=2
  awk -v q="'" -v bt='`' -v h="$h" -v d="$d" -v ml="$ml" -v long=20000 '
    function cnt(s, c,  a) { return s == "" ? 0 : split(s, a, c) - 1 }
    # 정의 값 훑기: s 의 k 번째 글자부터. 끝나면 ind=0 과 끝 글자 자리를, 줄 끝까지 이어지면 length+1 을 돌려준다
    function scan(s, k,  n, c) {
      n = length(s)
      for (; k <= n; k++) {
        c = substr(s, k, 1)
        if (dq != "") { if (c == dq) dq = ""; continue }
        if (c == "}") { ind = 0; return k }
        if (dep > 0) {
          if (c == "(") dep++; else if (c == ")") dep--; else if (c == "\"" || c == q) dq = c
          continue
        }
        if (c == ";" || c == "\"" || c == q || c == "<" || c == ">") { ind = 0; return k }
        if (c == "(") dep++
      }
      return k
    }
    BEGIN { defre = "(^|[{;[:space:]\"" q "])--[A-Za-z0-9_-]+[[:space:]]*:" }
    { out = ""; s = $0
      while (s != "") {
        if (inb) { i = index(s, endc); if (!i) break; s = substr(s, i + length(endc)); inb = 0; continue }
        i = index(s, "/*"); j = h ? index(s, "<!--") : 0
        if (!i && !j) { out = out s; break }
        if (j && (!i || j < i)) { out = out substr(s, 1, j - 1); s = substr(s, j + 4); endc = "-->" }
        else { out = out substr(s, 1, i - 1); s = substr(s, i + 2); endc = "*/" }
        inb = 1
      }
      if (length($0) > long) { ind = 0; print out; next }
      if (d) {
        r = ""; s = out
        if (ind) { k = scan(s, 1); s = ind ? "" : substr(s, k) }
        while (s != "" && match(s, defre)) {
          c1 = substr(s, RSTART, 1)
          r = r substr(s, 1, RSTART - 1) (c1 == "-" ? "" : c1)
          ind = 1; dep = 0; dq = ""
          k = scan(s, RSTART + RLENGTH); s = ind ? "" : substr(s, k)
        }
        out = r s
        if (ind) { dq = ""; if (!ml || (ml == 2 && dep <= 0)) ind = 0 }
      }
      for (k = 1; k < length(out); k++)
        if (substr(out, k, 2) == "//" && (k == 1 || substr(out, k - 1, 1) ~ /[ \t]/)) {
          pre = substr(out, 1, k - 1)
          if (cnt(pre, "\"") % 2 == 0 && cnt(pre, q) % 2 == 0 && cnt(pre, bt) % 2 == 0) { out = pre; break }
        }
      print out }' "./$1"
}

pats=(); caps=(); cnts=(); locs=()
cap_re='(^|[^0-9])([0-9]+)곳'
if [ -f "$allow" ]; then
  while IFS= read -r l || [ -n "$l" ]; do
    l="${l%$'\r'}"; why=""
    case "$l" in *'#'*) why="${l#*#}" ;; esac
    l="${l%%#*}"; l="${l#"${l%%[![:space:]]*}"}"; l="${l%"${l##*[![:space:]]}"}"
    [ -n "$l" ] || continue
    cap=""; [[ "$why" =~ $cap_re ]] && cap="${BASH_REMATCH[2]}"
    pats+=("$l"); caps+=("$cap"); cnts+=(0); locs+=("")
  done < "$allow"
fi
# 맞는 줄 번호를 hit 에 둔다
allowed() { local i; hit=-1; for ((i=0; i<${#pats[@]}; i++)); do [[ "$1" == ${pats[$i]} ]] && { hit=$i; return 0; }; done; return 1; }

if [ "$(cd "$(git rev-parse --show-toplevel 2>/dev/null || echo /)" && pwd -P)" = "$(pwd -P)" ]; then   # 다른 저장소의 하위 폴더면 그 저장소 무시 목록을 따르지 않는다
  list() { git ls-files -z --cached --others --exclude-standard; }
else
  list() { find . \( -name node_modules -o -name dist -o -name build -o -name .git \) -prune -o -type f -print0; }
fi

# 걷어 낸 글을 txt 에 받아 종료 코드를 본다. 프로세스 치환에 바로 넘기면 awk 실패가 "색 없음"으로 통과한다(#178)
read_clean() { txt=$(uncomment "$1") || { echo "[check-tokens] $1 를 읽지 못했어요(주석 걷기 실패). Fix: 이 기기의 awk 로 'bash scripts/harness/check-tokens.sh' 를 다시 돌려 오류를 보세요."; exit 1; }; }

hits=0; files=0; found=""
while IFS= read -r -d '' f; do
  f="${f#./}"
  case "$f" in *$'\n'*|*$'\r'*) continue ;; esac   # 이름에 줄바꿈이 든 파일은 CI 로그 줄을 위조할 수 있다
  [ -L "$f" ] && continue                          # 링크는 저장소 밖을 가리킬 수 있다
  [ -f "$f" ] || continue
  if [[ "$f" =~ \.($style)$ ]]; then pat="$pat_style"; elif [[ "$f" =~ \.($code)$ ]]; then pat="$pat_code"; else continue; fi
  if allowed "$f"; then      # [[ == ]] 의 * 는 / 도 넘는다(src/*.css 는 하위 폴더까지)
    [ "$baseline" = 1 ] && continue
    [ -n "${caps[$hit]}" ] || continue
    read_clean "$f"
    while IFS= read -r m; do   # 상한이 있는 줄: 세기만 하고, 넘으면 끝에서 위치와 함께 알린다
      cnts[$hit]=$((cnts[$hit]+1)); locs[$hit]="${locs[$hit]}[check-tokens] $f:${m%%:*}: ${m#*:}"$'\n'
    done < <(printf '%s\n' "$txt" | grep -nEo "$pat" 2>/dev/null)
    continue
  fi
  read_clean "$f"
  files=$((files+1)); n=0
  while IFS= read -r m; do
    [ "$baseline" = 1 ] || echo "[check-tokens] $f:${m%%:*}: ${m#*:}"
    n=$((n+1))
  done < <(printf '%s\n' "$txt" | grep -nEo "$pat" 2>/dev/null)
  [ "$n" -gt 0 ] && { hits=$((hits+n)); found="$found$n"$'\t'"$f"$'\n'; }
done < <(list)

if [ "$baseline" = 1 ]; then
  { : >> "$allow"; } 2>/dev/null || { echo "[check-tokens] $allow 에 쓸 수 없어요. Fix: 폴더가 있는지, 쓰기 권한이 있는지 보세요."; exit 1; }
  [ -s "$allow" ] && [ -n "$(tail -c1 "$allow")" ] && echo >> "$allow"   # 끝 줄에 이어 붙지 않게
  today=$(date +%F); added=0; spots=0; bad=0
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    n="${line%%$'\t'*}"; f="${line#*$'\t'}"
    # 예외 파일은 # 뒤를 주석으로, 앞뒤 공백을 지우고 읽는다. 그렇게 읽으면 달라지는 경로는 적지 않는다.
    case "$f" in *'#'*|[[:space:]]*|*[[:space:]]) echo "[check-tokens] '$f' 는 경로에 # 나 앞뒤 공백이 있어 예외 파일에 적을 수 없어요. Fix: 파일 이름을 바꾸거나 색을 토큰으로 고치세요."; bad=1; continue ;; esac
    # 글롭·extglob 문자는 그 글자로만 맞게
    printf '%s  # 기준선 %s, %s곳\n' "$(printf '%s' "$f" | sed 's/[][*?\\+@!()|]/\\&/g')" "$today" "$n" >> "$allow" \
      || { echo "[check-tokens] $allow 에 '$f' 를 쓰지 못했어요."; bad=1; continue; }
    added=$((added+1)); spots=$((spots+n))
  done <<< "$found"
  echo "[check-tokens] 기준선: 파일 ${added}개(${spots}곳)를 $allow 에 더했어요. 줄마다 이슈 번호를 붙이고, 고친 파일은 줄을 지우세요."
  exit $bad
fi

over=0
for ((i=0; i<${#pats[@]}; i++)); do
  c="${caps[$i]}"; [ -n "$c" ] || continue
  if [ "${cnts[$i]}" -gt "$c" ]; then
    printf '%s' "${locs[$i]}"
    echo "[check-tokens] ${pats[$i]}: 하드코딩한 색 ${cnts[$i]}곳 — 기준선 상한 ${c}곳을 넘었어요. Fix: 새로 더한 색을 디자인 토큰으로 바꾸세요(상한을 올리지 마세요)."
    over=1
  elif [ "${cnts[$i]}" -lt "$c" ]; then
    echo "[check-tokens] ${pats[$i]}: 색이 ${cnts[$i]}곳으로 줄었어요. $allow 에서 상한을 ${cnts[$i]}곳으로 줄이세요$([ "${cnts[$i]}" = 0 ] && echo "(0곳이면 줄을 지우세요)")."
  fi
done

if [ "$hits" -gt 0 ] || [ "$over" = 1 ]; then
  [ "$hits" -gt 0 ] || { echo "[check-tokens] 기준선 상한을 넘은 파일이 있어요."; exit 1; }
  echo "[check-tokens] 하드코딩한 색 ${hits}곳. Fix: 디자인 토큰(CSS var(--…)·테마 색)을 쓰세요. 토큰 원본 파일이거나 손대지 않을 기존 코드면 $allow 에 경로와 이유를 적으세요."
  exit 1
fi
echo "[check-tokens] 파일 ${files}개 확인, 하드코딩한 색 없음"
exit 0
