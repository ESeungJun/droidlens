# DroidLens 데스크톱 — Tauri 껍데기 (#190)

Electron 앱(`apps/desktop`)과 같은 화면·처리기를 Tauri 창 + Node sidecar 로 띄워요. 아직 배포(release.yml)에는 들어가지 않아요(6단계에서 `tauri-build.yml` 로 바꿔요).
설계는 `docs/설계서.md` 「데스크톱 껍데기 Tauri 전환」을 봐 주세요.

| 폴더 | 하는 일 |
|---|---|
| `sidecar/` | Node 입구. `apps/desktop/src/main/ipc/*.ts` 처리기를 그대로 등록하고, OS 일은 `host-tauri.ts` 가 Rust 에 되묻는다 |
| `src-tauri/` | Rust 껍데기. 창·`dl_invoke`·sidecar 수명·대화상자·외부 링크·클립보드·테마·미리보기(`report://`) |
| `scripts/prepare-resources.mjs` | 앱에 묶을 자원(MCP·에이전트 APK·scrcpy·agents·node)을 `dist-res`·`dist-bin` 에 모은다 |

## 빌드

```sh
pnpm build && pnpm fetch:scrcpy                   # core·mcp 와 scrcpy
node scripts/fetch-node.mjs darwin-arm64          # 묶을 공식 Node(버전·SHA256 고정). darwin-x64·win-x64·win-arm64
pnpm --filter @droidlens/desktop build            # 화면(out/renderer)
pnpm --filter @droidlens/desktop-tauri build:sidecar
node apps/desktop-tauri/scripts/prepare-resources.mjs --target darwin-arm64
cd apps/desktop-tauri/src-tauri && npx @tauri-apps/cli@2.12.4 build --target aarch64-apple-darwin --bundles app,dmg
node apps/desktop-tauri/scripts/collect.mjs aarch64-apple-darwin   # release/DroidLens-<버전>-mac-arm64.{dmg,zip}
```

- 묶는 node 는 `scripts/fetch-node.mjs` 가 받은 nodejs.org 공식 바이너리를 쓴다. 없고 지금 기기용이면 지금 node 를 쓰는데, Homebrew node 는 다른 맥에서 뜨지 않아 `prepare-resources` 가 거절해요.
- Windows 설정은 `src-tauri/tauri.windows.conf.json` 이 기본 설정에 덮어써요(NSIS, `node.exe`, 사용자 범위 설치).
- 앱 자동 설치는 `cargo` 기능 `self-update` 로 만든 빌드에서만 켜져요(기본 꺼짐, 6단계에서 릴리스 빌드에 켠다).
- 창 없이 묶은 node·sidecar 만 확인: `node scripts/smoke-sidecar.mjs <node> <sidecar.mjs> <임시 폴더>`(개발 실행으로 띄워 Claude 설정을 건드리지 않아요).
- CI: `.github/workflows/tauri-build.yml` 이 mac arm64·x64, Windows x64·arm64 를 묶어 작업 산출물로 남겨요(서명 없음).
- 묶지 않고 검사만 할 때는 `node scripts/prepare-resources.mjs --stub` 뒤 `cargo clippy --all-targets -- -D warnings`·`cargo test`.

## 시험

- `pnpm --filter @droidlens/desktop-tauri test`: 틀 형식·Tauri Host·채널 목록·sidecar 로그·메인 창 초기화 스크립트(init.js)·배포 준비(Node 고정·릴리스 이름·업데이트 설치 단계·MCP 등록 명령)
- `cargo test`(src-tauri): 틀 읽기·외부 주소 검사·미리보기 주소·CSP·sidecar 배치·환경 변수 허용 목록·틀 상한·연결 세대
