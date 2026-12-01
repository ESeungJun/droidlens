# desktop-tauri (#172 시험판, 머지하지 않음)

Electron 데스크톱 앱을 Tauri 로 옮길 만한지 재려고 만든 시험판이다. `spike/172-tauri` 브랜치에만 있다.

- `src-tauri/`: Tauri 2.12.5 껍데기. 창 하나와 `dl_invoke` 명령 하나. 렌더러의 `window.dl` 을 초기화 스크립트로 만든다.
- `sidecar/`: Node 동반 실행. `apps/desktop/src/main/ipc/*.ts` 를 그대로 등록하고 stdin/stdout 한 줄 JSON 으로 주고받는다. `electron` 은 `electron-shim.ts` 로 바꾼다.
- 렌더러는 `apps/desktop` 의 화면을 그대로 쓴다(`electron-vite build` 의 `out/renderer`).
- `measure/`: 측정 스크립트. 경로는 워크트리 `.work/` 배치(기준 앱 `.work/base`, Node 바이너리 `.work/dl`)를 전제로 한다.

## 빌드
```
pnpm -C apps/desktop exec electron-vite build
esbuild apps/desktop-tauri/sidecar/main.ts --bundle --platform=node --format=esm --outfile=apps/desktop-tauri/dist-sidecar/sidecar.mjs --alias:electron=./apps/desktop-tauri/sidecar/electron-shim.ts
# dist-bin/node: 공식 node v26.13.0 darwin-arm64, dist-res/: 기준 앱 Resources 의 mcp·scrcpy·agent·agents
cd apps/desktop-tauri/src-tauri && cargo tauri build --bundles app   # tauri-cli 2.12.4
```

## 못 옮긴 것
- 파일 대화상자(QA 문서 고르기·화면 지도 내보내기/가져오기), qa.ts 의 새 창(BrowserWindow), 자동 업데이트
- 미러링: scrcpy 영상 조각(바이너리)을 JSON 줄로 보내면 렌더러 디코더가 깨진다. 스냅샷 이미지(Uint8Array)도 JSON 으로 가면 깨진다 → 바이너리는 Tauri 의 raw 응답이나 사용자 프로토콜로 따로 보내야 한다
