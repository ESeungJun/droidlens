// #172 시험판 sidecar: 데스크톱 main 의 IPC 핸들러를 그대로 등록하고, stdin/stdout 한 줄 JSON 으로 Tauri(Rust)와 주고받는다.
//   요청 {"id":1,"ch":"qaPlans","args":[]}  → 응답 {"id":1,"res":{ok,data|error}}
//   이벤트(렌더러로 보내던 webContents.send) → {"ev":"qa:event","payload":…}
import { createInterface } from 'node:readline';
import { handlers } from './electron-shim';
import { handle, setWindow } from '../../desktop/src/main/context';
import * as appIpc from '../../desktop/src/main/ipc/app';
import * as chatIpc from '../../desktop/src/main/ipc/chat';
import * as deviceIpc from '../../desktop/src/main/ipc/device';
import * as filesIpc from '../../desktop/src/main/ipc/files';
import * as graphIpc from '../../desktop/src/main/ipc/graph';
import * as logcatIpc from '../../desktop/src/main/ipc/logcat';
import * as mirrorIpc from '../../desktop/src/main/ipc/mirror';
import * as qaIpc from '../../desktop/src/main/ipc/qa';
import * as recordIpc from '../../desktop/src/main/ipc/record';
import * as scriptIpc from '../../desktop/src/main/ipc/script';
import * as sdkIpc from '../../desktop/src/main/ipc/sdk';
import * as settingsIpc from '../../desktop/src/main/ipc/settings';

const out = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n');
// 렌더러로 보내던 이벤트는 stdout 으로
setWindow({ webContents: { send: (ev: string, payload: unknown) => out({ ev, payload }) } } as never);
for (const m of [deviceIpc, mirrorIpc, recordIpc, appIpc, logcatIpc, graphIpc, sdkIpc, scriptIpc, chatIpc, filesIpc, settingsIpc, qaIpc]) m.register(handle);

// 미러링은 시험판 밖: scrcpy 영상 조각(바이너리)을 JSON 줄로 보내면 렌더러 디코더가 깨진다(아래 기록 참고)
handlers.set('mirrorStart', async () => ({ ok: false, error: '시험판(Tauri)에서는 미러링을 아직 옮기지 않았어요' }));

createInterface({ input: process.stdin }).on('line', async (line) => {
  let msg: { id: number; ch: string; args?: unknown[] };
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.ch === '__log') { console.error('[renderer]', ...(msg.args ?? [])); return out({ id: msg.id, res: { ok: true } }); }
  const fn = handlers.get(msg.ch);
  if (!fn) return out({ id: msg.id, res: { ok: false, error: `없는 채널: ${msg.ch}` } });
  out({ id: msg.id, res: await fn(null, ...(msg.args ?? [])) });
});
process.stdin.on('end', () => process.exit(0));
out({ ev: 'sidecar:ready', payload: { channels: handlers.size } });
