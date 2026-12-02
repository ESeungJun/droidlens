/**
 * Tauri 껍데기의 Node sidecar 입구 (#190). 데스크톱 main 의 IPC 처리기를 그대로 등록하고,
 * 표준 입출력 틀(frame.ts)로 Rust 와 주고받는다. 포트를 열지 않는다.
 *
 * Rust → sidecar  {t:'call', id, ch, args, win}   화면 호출(win = 보낸 창 label)
 *                 {t:'host', hid, res}             Host 요청의 답
 *                 {t:'shutdown'}                   종료 정리 부탁
 * sidecar → Rust  {t:'ready', channels, events}    처리기 등록 끝(Rust 가 이 채널 목록으로 화면 호출을 거른다)
 *                 {t:'res', id, res}               화면 호출의 답(바이트면 바이너리 틀 {t:'res', id})
 *                 {t:'ev', ev, payload}            화면으로 보낼 이벤트
 *                 {t:'host', hid, host, args}      OS 기능 부탁(대화상자·클립보드 등)
 *                 {t:'quit'}                       앱 종료 부탁(업데이트 설치 등)
 */
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readConfig } from '../../desktop/src/main/context';
import { isThemeSource, setHost } from '../../desktop/src/main/host';
import { flushGraphs, installAgentApk, registerAll, stopAll } from '../../desktop/src/main/lifecycle';
import { cleanupOldUpdates } from '../../desktop/src/main/updater';
import { moveMcpRegistration } from '../../desktop/src/main/ipc/settings';
import { EVENT_CHANNELS, INVOKE_CHANNELS, isInvokeChannel } from '../../desktop/src/shared/channels';
import { encodeBin, encodeJson, FrameDecoder, type Frame } from './frame';
import { createTauriHost, MAIN_WINDOW } from './host-tauri';
import { createLog } from './log';

// stdout 은 틀 전용이다. 다른 코드의 console.log 가 섞이면 틀이 깨지므로 로그는 stderr 와 파일로 돌린다(log.ts)
const { log, debug } = createLog({ dir: process.env.DROIDLENS_HOME ?? join(homedir(), '.droidlens'), debug: !!process.env.DROIDLENS_DEBUG });
console.log = (...a: unknown[]) => debug('[log]', ...a);
console.info = console.log;
console.debug = console.log;
// console.dir·table 도 stdout 으로 쓰므로 같이 돌린다(틀이 깨지지 않게)
console.dir = (o: unknown) => debug('[dir]', o);
console.table = (o: unknown) => debug('[table]', o);
console.warn = (...a: unknown[]) => log('[warn]', ...a);
console.error = (...a: unknown[]) => log('[error]', ...a);

const write = (b: Buffer): void => {
  process.stdout.write(b);
};
const out = {
  json: (v: unknown) => write(encodeJson(v)),
  bin: (meta: unknown, bytes: Uint8Array) => write(encodeBin(meta, bytes)),
};

const { host, handlers, settle, failAll } = createTauriHost(out);
setHost(host);
registerAll();

async function call(id: number, ch: unknown, args: unknown, win: unknown): Promise<void> {
  const reply = (res: unknown) => out.json({ t: 'res', id, res });
  // 메인 창이 아닌 곳(미리보기 창)에서 온 호출과 목록 밖 채널은 받지 않는다. Rust 도 같은 확인을 한다
  if (win !== MAIN_WINDOW) return reply({ ok: false, error: '허용되지 않은 창에서 온 호출입니다' });
  if (!isInvokeChannel(ch)) return reply({ ok: false, error: `허용되지 않은 채널: ${String(ch)}` });
  const fn = handlers.get(ch);
  if (!fn) return reply({ ok: false, error: `처리기가 없는 채널: ${ch}` });
  const res = (await fn(...(Array.isArray(args) ? args : []))) as { ok: boolean; data?: unknown };
  // PNG 같은 바이트 응답은 JSON 으로 바꾸지 않고 바이너리 틀로 보낸다(화면은 Uint8Array 로 받는다)
  if (res?.ok && res.data instanceof Uint8Array) return out.bin({ t: 'res', id }, res.data);
  reply(res);
}

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  failAll('앱을 끝내는 중입니다');
  try {
    stopAll();
    await flushGraphs();
  } catch (e) {
    log('종료 정리 실패', e);
  }
  process.exit(0);
}

function onFrame(f: Frame): void {
  if (f.kind !== 1) return; // Rust → sidecar 는 JSON 틀만 쓴다
  const m = f.json as { t?: string; id?: number; ch?: unknown; args?: unknown; win?: unknown; hid?: number; res?: { ok?: boolean; data?: unknown; error?: string } };
  if (m.t === 'call' && typeof m.id === 'number') {
    call(m.id, m.ch, m.args, m.win).catch((e) => out.json({ t: 'res', id: m.id, res: { ok: false, error: (e as Error).message } }));
  } else if (m.t === 'host' && typeof m.hid === 'number') {
    settle(m.hid, m.res);
  } else if (m.t === 'shutdown') {
    void shutdown();
  }
}

const decoder = new FrameDecoder();
process.stdin.on('data', (chunk: Buffer) => {
  let frames: Frame[];
  try {
    frames = decoder.push(chunk);
  } catch (e) {
    log('틀 형식이 틀려 끝냅니다', e);
    void shutdown();
    return;
  }
  for (const f of frames) onFrame(f);
});
// 껍데기가 죽어 stdin 이 닫히면 스스로 정리하고 끝낸다(고아 방지)
process.stdin.on('end', () => void shutdown());
process.on('uncaughtException', (e) => log('uncaughtException', e));
process.on('unhandledRejection', (e) => log('unhandledRejection', e));

void (async () => {
  const { theme } = await readConfig().catch(() => ({}) as Record<string, unknown>);
  // 저장된 테마를 껍데기에 알린다. 창은 ready 뒤에 보이므로 다른 테마가 비치지 않는다
  if (isThemeSource(theme)) await host.setTheme(theme).catch(() => undefined);
  installAgentApk().catch((e) => log('에이전트 APK 복사 실패', e));
  cleanupOldUpdates().catch(() => undefined);
  out.json({ t: 'ready', channels: INVOKE_CHANNELS, events: EVENT_CHANNELS });
  // 옛 Electron 앱 경로로 등록된 MCP 를 묶은 node 로 다시 등록한다(설계서 「MCP 서버 실행 경로」). 화면은 기다리지 않는다
  moveMcpRegistration()
    .then((moved) => moved && log('MCP 를 새 앱 경로로 다시 등록했습니다'))
    .catch((e) => log('MCP 다시 등록 실패', e));
})();
