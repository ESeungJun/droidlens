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

/**
 * 지금 node 경로로 다시 등록하면 안 되는 이유. macOS 가 다운로드 폴더에서 바로 연 앱을 옮겨 실행하는 임시 위치(App Translocation)나
 * DMG 안에서 실행 중이면, 재부팅·마운트 해제 뒤 그 경로가 사라지거나 다른 볼륨을 가리킨다. 다음 정상 실행 때 옮긴다
 */
export function mcpSkipReason(execPath: string): string | undefined {
  if (execPath.includes('/AppTranslocation/') || execPath.startsWith('/Volumes/')) {
    return `앱이 임시 위치에서 실행 중이라 MCP 를 다시 등록하지 않습니다(${execPath}). 응용 프로그램 폴더로 옮긴 뒤 다시 여세요`;
  }
  return undefined;
}

/** 읽어 둔 옛 항목(command·args·env)을 다시 등록하는 명령. 다시 등록에 실패했을 때 되돌린다. 모양이 다르면 undefined */
export function mcpRestoreArgs(entry: unknown): string[] | undefined {
  if (!entry || typeof entry !== 'object') return undefined;
  const e = entry as { command?: unknown; args?: unknown; env?: unknown };
  if (typeof e.command !== 'string') return undefined;
  const args = e.args ?? [];
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) return undefined;
  const env = e.env && typeof e.env === 'object' ? Object.entries(e.env as Record<string, unknown>) : [];
  if (!env.every(([, v]) => typeof v === 'string')) return undefined;
  return ['mcp', 'add', '--scope', 'user', 'droidlens', ...env.flatMap(([k, v]) => ['-e', `${k}=${v as string}`]), '--', e.command, ...(args as string[])];
}
