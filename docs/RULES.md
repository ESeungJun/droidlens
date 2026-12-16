# 코드 규칙표

이 저장소의 코드 규칙마다 무엇이 막는지 적는다. 장치가 없으면 `글` 이라고 그대로 적는다.
`scripts/harness/check-rules.sh` 가 적힌 장치·시험 파일이 실제로 있는지, 장치에 시험이 있는지 확인한다(CI 에서도 돈다).

규칙이 생기는 곳은 세 군데다.
- **설계서**: `docs/설계서.md` "구조 규칙" 표(`S1`, `S2` …: 의존 방향, 모듈 경계, 금지 API). 출처 칸에 `설계서 S1` 처럼 ID 를 적는다. 빠진 ID 가 있으면 check-rules 가 실패한다. 구현 하네스를 깔 때 몇 개를 바로 장치로 만든다.
- **리뷰 지적**: review-all·사람 리뷰에서 같은 지적이 두 번 나오면 여기에 올린다.
- **사용자 지적**: 사용자가 같은 실수를 두 번 짚으면 여기에 올린다.

경로는 백틱으로 감싸고 `/` 나 `.` 이 들어가게 쓴다(예: `lint.config.js`, `tests/rule1.test.ts`). 칸 안에 세로선을 쓰려면 `\|`.

장치로 만드는 순서: 코드 구조·타입으로 아예 못 하게 → 린트 규칙 → 테스트 → CI → 그래도 판단이 필요하면 글.
새 장치는 **과거 실수를 시험으로 먼저 넣어 실패하는 것을 확인한 뒤** 만든다.

| 번호 | 규칙 | 출처 | 장치 | 시험 | 메모 |
|---|---|---|---|---|---|
| 1 | main 의 파일 IPC 는 DroidLens 데이터 폴더 안 경로만 연다 | 설계서 S4 | `apps/desktop/src/main/ipc/files.ts` | `apps/desktop-tauri/test/files-guard.test.mjs` | `insideHome`. 홈 밖·`..`·이름 앞부분만 같은 옆 폴더·밖을 가리키는 심볼릭 링크를 거부하는지 본다(#201). apps/desktop 에 시험 도구가 없어 Tauri 시험(sidecar 가 같은 처리기를 묶음)으로 돈다 |
| 2 | 색은 디자인 토큰으로만 쓴다(하드코딩 금지) | design-system 4절 | `scripts/harness/check-tokens.sh` | `scripts/harness/tests/check-tokens.test.sh` | 토큰 원본·기준선은 `scripts/harness/tokens.allow`. 토큰 원본: 데스크톱 `tokens.css`, 리포트 `report-tokens.ts`(기준선은 #94 에서 없앰) |
| 3 | 기능 지도의 코드·확인 스크립트·시나리오가 실제로 있다 | qa-check | `scripts/harness/check-map.sh` | `scripts/harness/tests/check-map.test.sh` | 지도는 `docs/기능지도.md`, 확인 스크립트는 `scripts/verify/`(지도에 없는 `F<번호>-…` 스크립트도 실패), 시나리오는 `docs/시나리오.md` |
| 4 | core 는 데스크톱·MCP 를 import 하지 않는다 | 설계서 S1 | `scripts/harness/check-layers.sh` | `scripts/harness/tests/check-layers.test.sh` | |
| 5 | 렌더러는 Node·electron 모듈을 직접 쓰지 않는다(main 과는 `window.dl` 로만) | 설계서 S2 | `scripts/harness/check-layers.sh` | `scripts/harness/tests/check-layers.test.sh` | |
| 6 | 데스크톱·MCP 는 adb 를 직접 띄우지 않는다 | 설계서 S3 | `scripts/harness/check-layers.sh` | `scripts/harness/tests/check-layers.test.sh` || `'adb'` 를 글자 그대로 넘긴 호출만 잡는다(변수로 넘기면 리뷰에서 본다) |
| 7 | MCP 스크립트 도구는 scripts 폴더(실행이면 프로젝트 폴더) 안만 읽고 쓴다 | 설계서 S5 | `packages/mcp/src/tools/scenario.ts` | `packages/mcp/test/script-guard.test.mjs` | `guardPath`·`suitePath`. 밖 절대 경로·`..`·밖을 가리키는 파일·폴더 링크·대상이 없는 링크·suite 폴더 안 링크를 거부하는지 본다(#201) |
| 8 | 확인 필수 버튼은 사람이 켠 허용 없이 누르지 않는다 | 설계서 S6 | `packages/mcp/src/common.ts` | `packages/mcp/test/qa.test.mjs` | `dangerAllowed`. `tools.test.mjs`·`qa-run.test.mjs` 도 같은 경로를 본다 |
| 9 | 공유되는 리포트·결과표의 조작 값은 가린다 | 설계서 S7 | `packages/core/src/redact.ts` | `packages/core/test/redact.test.mjs` | |
| 10 | QA 문서 글은 `<source>` 로 감싼 데이터로만 넘긴다 | 설계서 S8 | `packages/mcp/src/tools/qa.ts` | `packages/mcp/test/qa.test.mjs` | `qa_source_read` |
| 11 | 기기가 둘 이상 연결돼 있으면 모든 기기에 걸리는 adb 명령(`forward --remove-all`·`reverse --remove-all`·`kill-server`)을 쓰지 않는다 | 실수 기록 2026-11-27 | `.claude/hooks/adb-guard.mjs` | `scripts/harness/tests/adb-guard.test.sh` | 저장소 `.claude/settings.json` 의 PreToolUse(Bash) 훅. 이 저장소의 Claude Code 작업(서브에이전트 포함)에 걸린다. 포워드는 `adb -s <기기> forward --remove tcp:<포트>` 로 하나씩 |
| 12 | `gh pr merge` 로 머지 커밋을 만들면 제목(`--subject`)을 Conventional Commits 꼴로 정한다 | 실수 기록 2026-12-01 | `.claude/hooks/merge-subject-guard.mjs` | `scripts/harness/tests/merge-subject-guard.test.sh` | 저장소 `.claude/settings.json` 의 PreToolUse(Bash) 훅. `--squash`·`--rebase` 는 보지 않는다 |
| 13 | 데스크톱 main 은 electron 을 직접 import 하지 않고 `Host` 만 쓴다(입구 `index.ts`·구현 `host-electron.ts` 만 예외) | 설계서 S9 | `scripts/harness/check-host.sh` | `scripts/harness/tests/check-host.test.sh` | #190. 새 OS 기능이 필요하면 `apps/desktop/src/main/host.ts` 에 더하고 각 껍데기에 구현 |
| 14 | 채널 목록 `apps/desktop/src/shared/channels.ts` = main 의 `handle`·`send` 채널 | 설계서 S10 | `scripts/harness/check-host.sh` | `scripts/harness/tests/check-host.test.sh` | #190. 처음 돌렸을 때 화면이 안 부르는 처리기 `hierarchy` 를 찾아 지움 |
| 15 | 앱 버전은 여섯 파일(루트·core·mcp·desktop·desktop-tauri 의 `package.json`, Tauri `Cargo.toml`)에서 같다 | 리뷰 지적 #196 | `scripts/harness/check-version.sh` | `scripts/harness/tests/check-version.test.sh` | #190. 업데이터의 지금 버전·릴리스 파일 이름·Electron 버전이 서로 다른 파일에서 온다 |
| 16 | 문서가 코드 전환을 따라오고, 실수 기록이 멈추지 않는다(경고) | keel #108·#110 | `scripts/harness/check-drift.sh` | `scripts/harness/tests/check-drift.test.sh` | #203. 경고만(종료 0). 관계없는 폴더는 `scripts/harness/drift.ignore` |
| 17 | CI 자리가 하네스 검사·시험을 다 부른다 | keel #121 | `scripts/harness/check-ci.sh` | `scripts/harness/tests/check-ci.test.sh` | CI 자리는 `.github/workflows/ci.yml` 의 harness 작업. 검사를 더하거나 CI 를 옮기면 같은 PR 에서 고친다 |

## 실수 기록

`mistake-guard` 스킬로 적는다. 같은 꼴이면 횟수만 올린다. 횟수가 2 이상이면 표 번호(위 표의 번호)나 `보류: 이유` 를 적는다. 비면 `check-rules.sh` 가 실패한다.

| 날짜 | 실수 | 어디서 발견 | 횟수 | 표 번호 |
|---|---|---|---|---|
| 2026-11-27 | Flip3 포워드만 지우려고 `adb -s <기기> forward --remove-all` 을 실행해 다른 기기의 `droidlens_agent` 포워드까지 지움(`-s` 가 듣지 않는 명령) | #155 실기기 확인 정리 단계 | 1 | 11 |
| 2026-12-01 | PR 머지 커밋 제목을 `Merge pull request #179: …` 로 지정해 develop 의 커밋 검사 CI 가 실패함(96ada3c) | develop push CI | 1 | 12 |
