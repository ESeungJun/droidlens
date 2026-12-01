#!/bin/bash
# adb-guard 훅 시험(docs/RULES.md 11번). 저장소 루트에서: bash scripts/harness/tests/adb-guard.test.sh
# 가짜 adb 를 PATH 앞에 두고 기기 수를 바꿔 가며 훅에 Bash 호출을 넣어 본다. 작업 폴더는 이 폴더 안 .work
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../../.." && pwd)"
hook="$root/.claude/hooks/adb-guard.mjs"
work="$here/.work/ag-$$"; rm -rf "$work"; mkdir -p "$work/bin"
trap 'rm -rf "$work"' EXIT
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "실패: $1"; fi; }

# 가짜 adb: devices 면 $work/devices 내용을, 그 밖에는 아무것도 하지 않는다. $work/broken 이 있으면 실패
cat > "$work/bin/adb" <<EOF
#!/bin/bash
[ -f "$work/broken" ] && exit 1
[ "\$1" = devices ] && { echo "List of devices attached"; cat "$work/devices"; }
exit 0
EOF
chmod +x "$work/bin/adb"
devices() { printf "%b" "$1" > "$work/devices"; }
# 훅을 돌려 막았으면 0, 통과면 1. 출력은 $work/out
blocked() {
  local json; json=$(node -e 'process.stdout.write(JSON.stringify({tool_name:process.argv[1],tool_input:{command:process.argv[2]}}))' "${2:-Bash}" "$1")
  printf "%s" "$json" | PATH="$work/bin:$PATH" node "$hook" > "$work/out" 2>&1
  grep -q '"permissionDecision":"deny"' "$work/out"
}

two='R5CR813F19F\tdevice\nLMG820N99d7c2be\tdevice\n'
devices "$two"
# 2026-11-27 #155 정리 단계: -s 를 줬는데도 모든 기기의 포워드가 지워졌다
check "기기 2대 + -s 붙인 forward --remove-all 은 막음" 'blocked "adb -s R5CR813F19F forward --remove-all"'
check "막을 때 하나씩 지우는 방법을 알려 줌" 'grep -q "forward --remove tcp:" "$work/out"'
check "reverse --remove-all 도 막음" 'blocked "adb -s R5CR813F19F reverse --remove-all"'
check "kill-server 도 막음" 'blocked "adb kill-server"'
check "명령 사이에 끼어 있어도 막음" 'blocked "adb -s X shell am force-stop a && adb -s X forward --remove-all; echo done"'
check "절대 경로 adb 도 막음" 'blocked "/opt/android/platform-tools/adb forward --remove-all"'
check "하나씩 지우기는 통과" '! blocked "adb -s R5CR813F19F forward --remove tcp:7912"'
check "forward --list 는 통과" '! blocked "adb forward --list"'
check "adb 가 아닌 명령의 같은 글자는 통과" '! blocked "echo forward --remove-all"'
check "Bash 가 아닌 도구는 보지 않음" '! blocked "adb kill-server" Write'

devices 'R5CR813F19F\tdevice\nemulator-5554\toffline\n'
check "offline·unauthorized 기기도 셈" 'blocked "adb forward --remove-all"'

devices 'R5CR813F19F\tdevice\n'
check "기기 1대면 통과" '! blocked "adb -s R5CR813F19F forward --remove-all"'
devices ''
check "기기가 없으면 통과" '! blocked "adb kill-server"'

devices "$two"; touch "$work/broken"
check "기기 수를 모르면 막음" 'blocked "adb forward --remove-all"'
rm "$work/broken"

check "망가진 입력은 조용히 통과" 'printf "not json" | PATH="$work/bin:$PATH" node "$hook" >/dev/null 2>&1'

echo "adb-guard: 통과 $pass, 실패 $fail"
[ "$fail" -eq 0 ]
