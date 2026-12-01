// #172 시험판: Node 동반 실행(sidecar)에서 electron 모듈 대신 쓰는 최소 대역.
// main 의 ipc/*.ts 를 고치지 않고 그대로 돌리려고 쓰는 것만 흉내 낸다. 창 관련(대화상자·새 창)은 시험판에서 막는다
import { execFile, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

type Fn = (e: unknown, ...a: unknown[]) => unknown;
export const handlers = new Map<string, Fn>();
export const ipcMain = { handle: (ch: string, fn: Fn) => handlers.set(ch, fn) };

const res = process.env.DROIDLENS_RESOURCES ?? dirname(process.argv[1] ?? '.');
export const app = {
  isPackaged: !!process.env.DROIDLENS_RESOURCES,
  getVersion: () => process.env.DROIDLENS_VERSION ?? '0.0.0-tauri',
  getAppPath: () => res,
  getPath: (k: string) => (k === 'downloads' ? join(homedir(), 'Downloads') : k === 'home' ? homedir() : join(homedir(), '.droidlens', 'tauri-userdata')),
  quit: () => process.exit(0),
};
(process as unknown as { resourcesPath: string }).resourcesPath = res;

let theme: 'system' | 'light' | 'dark' = 'system';
export const nativeTheme = {
  get themeSource() { return theme; },
  set themeSource(v) { theme = v; },
  get shouldUseDarkColors() { return theme === 'dark'; },
};
export const shell = {
  openExternal: (u: string) => new Promise<void>((r) => execFile('open', [u], () => r())),
  openPath: (p: string) => new Promise<string>((r) => execFile('open', [p], (e) => r(e ? e.message : ''))),
  showItemInFolder: (p: string) => void execFile('open', ['-R', p]),
};
export const clipboard = {
  writeText: (t: string) => { const c = spawn('pbcopy'); c.stdin.end(t); },
};
const notInSpike = () => Promise.reject(new Error('시험판(Tauri)에서는 파일 대화상자를 아직 옮기지 않았어요'));
export const dialog = { showOpenDialog: notInSpike, showSaveDialog: notInSpike };
export class BrowserWindow {
  constructor() { throw new Error('시험판(Tauri)에서는 새 창을 아직 옮기지 않았어요'); }
  static getFocusedWindow() { return null; }
}
export default { ipcMain, app, nativeTheme, shell, clipboard, dialog, BrowserWindow };
