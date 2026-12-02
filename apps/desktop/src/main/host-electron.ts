import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron';
import { resolve } from 'node:path';
import { isExternalUrl, type Host } from './host';

/** Host 의 Electron 구현 (#190). 메인 창은 index.ts 가 만들어 setMainWindow 로 넣는다 */

let win: BrowserWindow | null = null;
export const mainWindow = () => win;
export const setMainWindow = (w: BrowserWindow | null) => {
  win = w;
};
/** 화면이 뜨기 전 창 배경. renderer/src/tokens.css 의 --bg 와 같은 색 */
export const windowBackground = () => (nativeTheme.shouldUseDarkColors ? '#0e0f12' : '#f4f5f7');

/**
 * 단계별 리포트를 앱 안 창으로 연다 (#98). 우리가 만든 파일만 띄우고, 노드·preload 없는 sandbox 창이다.
 * 다른 페이지로 가거나 새 창을 열려 하면 막고, http(s) 링크만 기본 브라우저로 넘긴다.
 */
function openPreview(file: string): void {
  const parent = win ?? undefined;
  const preview = new BrowserWindow({
    width: 1100,
    height: 900,
    parent,
    title: 'DroidLens',
    backgroundColor: parent?.getBackgroundColor(),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const external = (url: string) => {
    if (isExternalUrl(url)) void shell.openExternal(url);
  };
  preview.webContents.setWindowOpenHandler(({ url }) => {
    external(url);
    return { action: 'deny' };
  });
  preview.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    external(url);
  });
  void preview.loadFile(file);
}

export const electronHost: Host = {
  kind: 'electron',
  handle: (channel, fn) => {
    ipcMain.handle(channel, (e, ...args) => {
      // 메인 창의 최상위 화면이 보낸 호출만 받는다(미리보기 창·다른 프레임은 거절, #190)
      // senderFrame 은 호출마다 새 객체일 수 있어 === 로 견주지 않고 프레임 routingId 값으로 견준다
      if (!win || e.sender !== win.webContents || !e.senderFrame || e.senderFrame.routingId !== win.webContents.mainFrame.routingId) {
        return Promise.resolve({ ok: false, error: '허용되지 않은 창에서 온 호출입니다' });
      }
      return fn(...args);
    });
  },
  send: (channel, payload) => {
    win?.webContents.send(channel, payload);
  },
  openFiles: async ({ multiple, filters }) => {
    const r = await dialog.showOpenDialog(win!, { properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'], filters });
    return r.canceled ? [] : r.filePaths;
  },
  saveFile: async ({ defaultPath, filters }) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath, filters });
    return r.canceled || !r.filePath ? undefined : r.filePath;
  },
  openPreview: async (file) => openPreview(file),
  openExternal: async (url) => {
    if (!isExternalUrl(url)) throw new Error('https 주소만 열 수 있습니다');
    await shell.openExternal(url);
  },
  showItemInFolder: async (p) => shell.showItemInFolder(p),
  openPath: (p) => shell.openPath(p),
  copyText: async (t) => clipboard.writeText(t),
  theme: () => nativeTheme.themeSource,
  setTheme: async (t) => {
    nativeTheme.themeSource = t;
    win?.setBackgroundColor(windowBackground());
  },
  path: (name) => app.getPath(name),
  version: () => app.getVersion(),
  isPackaged: () => app.isPackaged,
  resourcesRoot: () => (app.isPackaged ? process.resourcesPath : resolve(app.getAppPath(), '../..')),
  appPid: () => process.pid,
  appExe: () => process.execPath,
  selfUpdateBlocked: () => undefined,
  quit: () => app.quit(),
};
