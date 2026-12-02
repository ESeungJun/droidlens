import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * sidecar 로그 (#190). stdout 은 틀 전용이라 로그는 stderr 와 파일로만 쓴다.
 * - 파일이 max 바이트를 넘으면 .1 로 밀어 두고 새로 쓴다(최대 두 파일).
 * - console.log·info 같은 디버그 줄은 debug(DROIDLENS_DEBUG)일 때만 파일에 남긴다. 경고·오류는 늘 남긴다.
 */
export const LOG_MAX = 5 * 1024 * 1024;

export function createLog(o: { dir: string; debug: boolean; max?: number; stderr?: (s: string) => void }) {
  const file = join(o.dir, 'sidecar.log');
  const max = o.max ?? LOG_MAX;
  const stderr = o.stderr ?? ((s: string) => void process.stderr.write(s));
  const fmt = (a: unknown[]) =>
    `${new Date().toISOString()} ${a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`;

  function toFile(line: string): void {
    try {
      mkdirSync(o.dir, { recursive: true });
      try {
        if (statSync(file).size + line.length > max) renameSync(file, `${file}.1`);
      } catch {
        /* 파일이 아직 없음 */
      }
      appendFileSync(file, line);
    } catch {
      /* 로그를 못 써도 계속 */
    }
  }

  /** 경고·오류: stderr 와 파일 둘 다 */
  const log = (...a: unknown[]): void => {
    const line = fmt(a);
    stderr(line);
    toFile(line);
  };
  /** 디버그 줄: stderr 에만, debug 면 파일에도 */
  const debug = (...a: unknown[]): void => {
    const line = fmt(a);
    stderr(line);
    if (o.debug) toFile(line);
  };
  return { log, debug, file };
}
