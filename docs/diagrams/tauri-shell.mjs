// 이슈 190 데스크톱 껍데기 Tauri 전환 설계 그림
// 렌더: node ~/.claude/skills/doc-diagrams/scripts/render.mjs docs/diagrams/tauri-shell.mjs docs/images
export default [
  {
    name: "tauri-shell",
    type: "custom",
    title: "데스크톱 껍데기 Tauri 전환 — 구성 (이슈 190)",
    sub: "번호 = 호출 순서. 응답은 같은 길을 거꾸로 간다",
    shape: "Tauri 껍데기가 웹뷰 화면과 Node sidecar 사이에 서서, 화면의 호출은 길이 틀(JSON·바이너리)로 sidecar 에 넘기고 sidecar 의 바이너리는 Channel 로 화면에 넘기며, OS 기능(대화상자·새 창·외부 링크)은 sidecar 가 껍데기에 되물어 쓴다. sidecar 는 오른쪽의 adb·claude·MCP 를 띄운다",
    boxes: [
      { id: "ui", at: [0, 1], icon: "browser", title: "화면 (웹뷰)", sub: "React 렌더러 그대로<br>window.dl 모양 유지", kind: "base" },
      { id: "shell", at: [1, 1], icon: "shield", title: "Tauri 껍데기 (Rust)", sub: "창·메뉴·수명 주기<br>dl_invoke · Channel", kind: "new" },
      { id: "car", at: [2, 1], icon: "code", title: "Node sidecar", sub: "ipc/*.ts 그대로 등록<br>Host 로 OS 기능 요청", kind: "new" },
      { id: "os", at: [1, 2.6], role: "note", title: "OS 기능 (Rust 플러그인)", sub: "대화상자 · 미리보기 창<br>외부 링크 · 클립보드 · 테마" },
      { id: "adb", at: [3, 0], icon: "console", title: "adb · scrcpy", kind: "infra" },
      { id: "claude", at: [3, 1], icon: "anthropic", title: "claude CLI", sub: "QA 회차 · 대화", kind: "infra" },
      { id: "mcp", at: [3, 2], icon: "api", title: "MCP 서버", sub: "번들 node + mcp.mjs", kind: "infra" },
    ],
    lines: [
      { from: "ui", to: "shell", num: 1, label: "invoke(채널, 인자)", fromSide: "right", toSide: "left" },
      { from: "shell", to: "car", num: 2, label: "stdin 길이 틀 (JSON·바이너리)", fromSide: "right", toSide: "left" },
      { from: "car", to: "os", num: 3, label: "Host 요청", fromSide: "bottom", toSide: "right" },
      { from: "shell", to: "ui", num: 4, label: "바이너리 Channel (미러 영상·스냅샷)", fromSide: "bottom", toSide: "bottom", dashed: true, k: "ok", via: [[460, 300], [130, 300]], labelAt: [295, 322] },
      { from: "car", to: "adb", label: "기기 명령", fromSide: "top", toSide: "left" },
      { from: "car", to: "claude", label: "띄움", fromSide: "right", toSide: "left" },
      { from: "car", to: "mcp", label: "등록·띄움", fromSide: "bottom", toSide: "left", k: "loop" },
    ],
  },
];
