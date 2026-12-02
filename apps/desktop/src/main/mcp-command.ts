/**
 * Claude Code 에 DroidLens MCP 서버를 등록하는 명령 (#190 4단계).
 * - Electron: 앱 실행 파일을 ELECTRON_RUN_AS_NODE=1 로 Node 처럼 쓴다
 * - Tauri: 앱에 묶은 node(sidecar 의 process.execPath)를 그대로 쓴다. Tauri 실행 파일은 Node 가 아니다
 */
export function mcpAddArgs(o: { execPath: string; script: string; electron: boolean }): string[] {
  return ['mcp', 'add', '--scope', 'user', 'droidlens', ...(o.electron ? ['-e', 'ELECTRON_RUN_AS_NODE=1'] : []), '--', o.execPath, o.script];
}

/**
 * ~/.claude.json 의 droidlens 항목이 옛 Electron 실행 파일로 등록돼 있어 Tauri 앱이 다시 등록해야 하는지.
 * Electron 이 등록한 것(ELECTRON_RUN_AS_NODE=1)만 본다. 사용자가 다른 node 로 직접 등록한 것은 건드리지 않는다
 */
export function mcpNeedsMove(entry: unknown, execPath: string): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const e = entry as { command?: unknown; env?: unknown };
  if (typeof e.command !== 'string' || e.command === execPath) return false;
  return (e.env as Record<string, unknown> | undefined)?.ELECTRON_RUN_AS_NODE === '1';
}
