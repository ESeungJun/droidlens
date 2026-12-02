# DroidLens 데스크톱 — Tauri 껍데기 (#190)

Electron 앱(`apps/desktop`)과 같은 화면·처리기를 Tauri 창 + Node sidecar 로 띄워요. 아직 배포(release.yml)에는 들어가지 않아요.
설계는 `docs/설계서.md` 「데스크톱 껍데기 Tauri 전환」을 봐 주세요.

| 폴더 | 하는 일 |
|---|---|
| `sidecar/` | Node 입구. `apps/desktop/src/main/ipc/*.ts` 처리기를 그대로 등록하고, OS 일은 `host-tauri.ts` 가 Rust 에 되묻는다 |
| `src-tauri/` | Rust 껍데기. 창·`dl_invoke`·sidecar 수명·대화상자·외부 링크·클립보드·테마·미리보기(`report://`) |
| `scripts/prepare-resources.mjs` | 앱에 묶을 자원(MCP·에이전트 APK·scrcpy·agents·node)을 `dist-res`·`dist-bin` 에 모은다 |

## 빌드

```sh
pnpm build && pnpm fetch:scrcpy                   # core·mcp 와 scrcpy
pnpm --filter @droidlens/desktop build            # 화면(out/renderer)
pnpm --filter @droidlens/desktop-tauri build:sidecar
DROIDLENS_NODE_BIN=<nodejs.org 공식 node> pnpm --filter @droidlens/desktop-tauri prepare:res
cd apps/desktop-tauri/src-tauri && cargo tauri build   # .app·.dmg
```

- 묶는 node 는 nodejs.org 공식 바이너리(22.14 이상)여야 해요. Homebrew node 는 다른 맥에서 뜨지 않고, `--disable-sigusr1` 을 모르는 옛 node 는 sidecar 가 뜨지 않아 `prepare:res` 가 거절해요.
- 묶지 않고 검사만 할 때는 `node scripts/prepare-resources.mjs --stub` 뒤 `cargo clippy --all-targets -- -D warnings`·`cargo test`.

## 시험

- `pnpm --filter @droidlens/desktop-tauri test`: 틀 형식·Tauri Host·채널 목록·sidecar 로그·메인 창 초기화 스크립트(init.js)
- `cargo test`(src-tauri): 틀 읽기·외부 주소 검사·미리보기 주소·CSP·sidecar 배치·환경 변수 허용 목록·틀 상한·연결 세대
