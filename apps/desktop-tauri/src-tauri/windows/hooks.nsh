; Tauri NSIS 설치 훅 (#190 4단계).
; 설치 폴더의 node.exe(sidecar, Claude Code 가 띄운 DroidLens MCP 서버)가 파일을 잡고 있으면 덮어쓰기에 실패한다.
; Tauri NSIS 는 앱 exe 만 끝내 주므로, 설치 전에 이 설치 폴더 안의 node.exe 만 골라 끝낸다(다른 곳의 node 는 건드리지 않는다).
; 설치 폴더 경로는 환경 변수로 넘긴다. PowerShell 글에 바로 넣으면 경로의 따옴표에서 깨진다
!macro NSIS_HOOK_PREINSTALL
  System::Call 'Kernel32::SetEnvironmentVariable(t "DROIDLENS_INSTDIR", t "$INSTDIR")'
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$d = $$env:DROIDLENS_INSTDIR.TrimEnd([char]92) + [char]92; Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $$_.Path -and $$_.Path.StartsWith($$d, [System.StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue"`
  Pop $0
!macroend
