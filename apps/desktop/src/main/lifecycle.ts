import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as dl from '@droidlens/core';
import { stopChat } from './chat';
import { stopQa } from './qa';
import { handle, resourcePath } from './context';
import { host } from './host';
import * as appIpc from './ipc/app';
import * as chatIpc from './ipc/chat';
import * as deviceIpc from './ipc/device';
import * as filesIpc from './ipc/files';
import * as graphIpc from './ipc/graph';
import * as logcatIpc from './ipc/logcat';
import * as mirrorIpc from './ipc/mirror';
import * as qaIpc from './ipc/qa';
import * as recordIpc from './ipc/record';
import * as scriptIpc from './ipc/script';
import * as sdkIpc from './ipc/sdk';
import * as settingsIpc from './ipc/settings';

/**
 * 껍데기(Electron 입구 index.ts · Tauri sidecar)가 함께 쓰는 시작·종료 순서 (#190).
 * setHost 를 부른 뒤에 쓴다.
 */

/** 기능별 IPC 처리기를 모두 건다 */
export function registerAll(): void {
  for (const m of [deviceIpc, mirrorIpc, recordIpc, appIpc, logcatIpc, graphIpc, sdkIpc, scriptIpc, chatIpc, filesIpc, settingsIpc, qaIpc]) m.register(handle);
}

/** 번들된 에이전트 APK를 ~/.droidlens/agent로 복사해 MCP 서버(별도 프로세스)도 쓸 수 있게 한다 */
export async function installAgentApk(): Promise<void> {
  const src = host().isPackaged()
    ? resourcePath('agent', 'droidlens-agent.apk')
    : resourcePath('android', 'agent', 'build', 'outputs', 'apk', 'release', 'agent-release.apk');
  if (!existsSync(src)) return;
  const dir = await dl.ensureDir('agent');
  await copyFile(src, join(dir, 'droidlens-agent.apk'));
}

/** 띄워 둔 외부 프로세스(claude·adb logcat·scrcpy·screenrecord)를 모두 정리한다 */
export function stopAll(): void {
  stopChat();
  stopQa();
  logcatIpc.stop();
  mirrorIpc.stop();
  recordIpc.stop();
}

/** 화면 그래프는 저장을 잠깐 미뤄 두므로 끝나기 전에 한 번 쓴다. 멈춰도 ms 뒤엔 넘어간다 */
export function flushGraphs(ms = 2000): Promise<unknown> {
  return Promise.race([dl.ScreenGraph.flushAll(), new Promise((r) => setTimeout(r, ms))]);
}
