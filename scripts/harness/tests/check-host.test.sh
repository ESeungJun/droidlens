#!/bin/bash
# check-host.sh 시험(docs/RULES.md 13·14번, #190). 저장소 루트에서: bash scripts/harness/tests/check-host.test.sh
# 작업 폴더는 이 폴더 안 .work (임시 폴더를 쓰지 않는다)
here="$(cd "$(dirname "$0")" && pwd)"; ch="$(dirname "$here")/check-host.sh"
work="$here/.work/ch-$$"; rm -rf "$work"; mkdir -p "$work"
trap 'rm -rf "$work"' EXIT
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "실패: $1"; fi; }
run() { (cd "$work" && bash "$ch" 2>&1); }
put() { mkdir -p "$work/$(dirname "$1")"; printf '%b' "$2" > "$work/$1"; }
reset() { rm -rf "$work"; mkdir -p "$work"; }

D=apps/desktop/src
ok_tree() {
  put $D/shared/channels.ts "export const INVOKE_CHANNELS: readonly string[] = [\n  'devices', 'tap',\n  'setTheme',\n];\nexport const EVENT_CHANNELS: readonly string[] = [\n  'logcat', 'qa:event',\n];\n"
  put $D/main/ipc/device.ts "import { host } from '../host';\nexport function register(handle) {\n  handle('devices', async () => 1);\n  handle('tap', async () => 1);\n  send('logcat', 1);\n}\n"
  put $D/main/ipc/settings.ts "// import { shell } from 'electron';\nhandle('setTheme', async () => host().setTheme('dark'));\n"
  put $D/main/qa.ts "send('qa:event', { x: 1 });\n"
  put $D/main/index.ts "import { app, BrowserWindow } from 'electron';\n"
  put $D/main/host-electron.ts "import { app, dialog, shell } from 'electron';\n"
  put $D/preload/index.ts "import { contextBridge, ipcRenderer } from 'electron';\n"
}

ok_tree
check "규칙을 지킨 트리는 통과(입구·Host 구현·preload 는 electron 허용, 주석 줄은 안 봄)" 'run >/dev/null'

reset; ok_tree; put $D/main/ipc/files.ts "import { shell } from 'electron';\n"
out=$(run)
check "13: ipc 파일이 electron 을 import 하면 실패" '! run >/dev/null'
check "13: 파일:줄과 규칙 번호를 알려 줌" 'printf "%s" "$out" | grep -q "main/ipc/files.ts:1:.*13"'

reset; ok_tree; put $D/main/updater.ts "import { app } from \"electron\";\n"
check "13: updater 등 main 의 다른 파일도 electron 을 import 하면 실패" '! run >/dev/null'

reset; ok_tree; put $D/main/context.ts "const { ipcMain } = require('electron');\n"
check "13: require('electron') 도 실패" '! run >/dev/null'

reset; ok_tree; put $D/main/ipc/extra.ts "handle('hierarchy', async () => 1);\n"
out=$(run)
check "14: 목록에 없는 처리기가 있으면 실패" '! run >/dev/null'
check "14: 남는 처리기 이름을 알려 줌" 'printf "%s" "$out" | grep -q "hierarchy"'

reset; ok_tree; put $D/main/ipc/device.ts "export function register(handle) {\n  handle('devices', async () => 1);\n  send('logcat', 1);\n}\n"
out=$(run)
check "14: 목록에 있는데 처리기가 없으면 실패" '! run >/dev/null'
check "14: 빠진 채널 이름을 알려 줌" 'printf "%s" "$out" | grep -q "tap"'

reset; ok_tree; put $D/main/qa.ts "send('qa:event', 1);\nsend('qa:secret', 1);\n"
check "14: 목록에 없는 이벤트를 보내면 실패" '! run >/dev/null'

reset; ok_tree; put $D/main/qa.ts "const x = 1;\n"
check "14: 목록의 이벤트를 아무도 안 보내면 실패" '! run >/dev/null'

reset; ok_tree; put $D/main/ipc/files.ts "import { shell } from 'electron/main';\n"
check "13: electron/main 같은 하위 경로 import 도 실패" '! run >/dev/null'

reset; ok_tree; put $D/main/ipc/files.ts "import 'electron';\n"
check "13: 부수효과 import 'electron' 도 실패" '! run >/dev/null'

reset; ok_tree; put $D/main/ipc/extra.ts "handle(\"ghost\", async () => 1);\n"
check "14: 큰따옴표로 쓴 처리기도 셈" '! run >/dev/null'

reset; ok_tree; put $D/main/ipc/extra.ts "handle(\`ghost3\`, async () => 1);\n"
check "14: 백틱으로 쓴 처리기도 셈" '! run >/dev/null'

reset; ok_tree; put $D/main/ipc/sock.ts "ws.send('ping');\nproc.handle('x');\n"
check "14: 다른 객체의 .send·.handle 은 채널로 세지 않음" 'run >/dev/null'

reset; ok_tree; rm "$work/$D/shared/channels.ts"
check "채널 목록 파일이 없으면 실패" '! run >/dev/null'

# #190: 목록을 as const 로 좁히고 아래에 판정 함수가 붙어도 목록만 읽는다
reset; ok_tree; put $D/shared/channels.ts "export const INVOKE_CHANNELS = [\n  'devices', 'tap',\n  'setTheme',\n] as const;\nexport type InvokeChannel = (typeof INVOKE_CHANNELS)[number];\nexport const EVENT_CHANNELS = [\n  'logcat', 'qa:event',\n] as const;\nconst invokeSet = new Set(['devices']);\n"
check "14: as const 목록과 뒤따르는 도움 줄은 목록으로 세지 않음" 'run >/dev/null'

echo "check-host 시험: 통과 $pass, 실패 $fail"
[ "$fail" -eq 0 ]
