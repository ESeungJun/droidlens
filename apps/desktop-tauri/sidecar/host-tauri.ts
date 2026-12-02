import { homedir } from 'node:os';
import { join } from 'node:path';
import { isExternalUrl, type Host, type PathName, type ThemeSource } from '../../desktop/src/main/host';
import type { InvokeChannel } from '../../desktop/src/shared/channels';

/**
 * Host 의 Tauri 구현 (#190). sidecar 안에서 돌고, 창·대화상자·클립보드 같은 OS 기능은 Rust 껍데기에 되묻는다.
 * 경로·버전·패키징 여부는 Rust 가 sidecar 를 띄울 때 넘긴 환경 변수로 안다.
 */

/** sidecar 가 Rust 로 보내는 것. 실제 틀로 바꾸는 일은 main.ts 가 한다 */
export interface Outbox {
  json(v: unknown): void;
  bin(meta: unknown, bytes: Uint8Array): void;
}

export type Handler = (...args: unknown[]) => Promise<unknown>;

/** 메인 창 이름. Rust 껍데기가 만드는 창 label 과 같아야 한다 */
export const MAIN_WINDOW = 'main';
export const TAURI_NO_INSTALL = 'Tauri 시험 빌드에서는 자동 설치를 하지 않습니다. 릴리스 페이지에서 받아 설치해 주세요';
/** Host 요청 응답을 기다리는 상한. 대화상자는 사람이 고르는 시간이 있어 길게 둔다 */
const HOST_TIMEOUT_MS = 10 * 60 * 1000;

export function createTauriHost(out: Outbox, env: NodeJS.ProcessEnv = process.env) {
  const handlers = new Map<string, Handler>();
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  let nextHid = 1;
  let theme: ThemeSource = 'system';

  /** Rust 에 OS 기능을 부탁하고 답을 기다린다 */
  function ask<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    const hid = nextHid++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(hid);
        reject(new Error(`껍데기 응답이 없습니다: ${name}`));
      }, HOST_TIMEOUT_MS);
      waiting.set(hid, { resolve: resolve as (v: unknown) => void, reject, timer });
      out.json({ t: 'host', hid, host: name, args });
    });
  }

  /** Rust 가 보낸 Host 응답 {hid, res:{ok,data|error}} 을 기다리던 요청에 넘긴다 */
  function settle(hid: number, res: { ok?: boolean; data?: unknown; error?: string } | undefined): void {
    const w = waiting.get(hid);
    if (!w) return;
    waiting.delete(hid);
    clearTimeout(w.timer);
    if (res?.ok) w.resolve(res.data);
    else w.reject(new Error(res?.error ?? '껍데기 요청이 실패했습니다'));
  }

  /** 껍데기가 끊길 때 기다리던 요청을 모두 끝낸다 */
  function failAll(message: string): void {
    for (const [hid, w] of waiting) {
      clearTimeout(w.timer);
      w.reject(new Error(message));
      waiting.delete(hid);
    }
  }

  const paths: Record<PathName, string> = {
    userData: env.DROIDLENS_USERDATA || join(homedir(), '.droidlens', 'app'),
    downloads: env.DROIDLENS_DOWNLOADS || join(homedir(), 'Downloads'),
    home: homedir(),
  };

  const host: Host = {
    kind: 'tauri',
    handle: (channel: InvokeChannel, fn) => {
      handlers.set(channel, fn);
    },
    send: (channel, payload) => {
      // 바이트 덩어리를 품은 이벤트(미러 영상 조각)는 바이너리 틀로. Rust 가 이 틀 본문을 그대로 화면 Channel 로 넘긴다(main.rs dl_events, init.js onBin)
      const data = (payload as { data?: unknown } | null)?.data;
      if (data instanceof Uint8Array) out.bin({ t: 'ev', ev: channel, payload: { ...(payload as object), data: undefined } }, data);
      else out.json({ t: 'ev', ev: channel, payload });
    },
    openFiles: async (o) => (await ask<string[] | null>('openFiles', { multiple: !!o.multiple, filters: o.filters })) ?? [],
    saveFile: async (o) => (await ask<string | null>('saveFile', { defaultPath: o.defaultPath, filters: o.filters })) ?? undefined,
    openPreview: async (file) => {
      await ask('openPreview', { file });
    },
    openExternal: async (url) => {
      if (!isExternalUrl(url)) throw new Error('https 주소만 열 수 있습니다');
      await ask('openExternal', { url });
    },
    showItemInFolder: async (path) => {
      await ask('showItemInFolder', { path });
    },
    openPath: async (path) => (await ask<string | null>('openPath', { path })) ?? '',
    copyText: async (text) => {
      await ask('copyText', { text });
    },
    theme: () => theme,
    setTheme: async (t) => {
      await ask('setTheme', { theme: t });
      theme = t;
    },
    path: (name) => paths[name],
    version: () => env.DROIDLENS_VERSION || '0.0.0',
    isPackaged: () => env.DROIDLENS_PACKAGED === '1',
    resourcesRoot: () => env.DROIDLENS_RESOURCES || process.cwd(),
    // 앱 프로세스는 sidecar 를 띄운 Rust 껍데기. 업데이트 설치는 이 프로세스와 sidecar 가 모두 끝난 뒤 앱을 바꾼다
    appPid: () => {
      const pid = Number(env.DROIDLENS_SHELL_PID);
      return Number.isSafeInteger(pid) && pid > 0 ? pid : process.ppid;
    },
    // 껍데기가 자기 exe 경로를 넘긴다(DROIDLENS_SHELL_EXE). Windows 설치가 실패하면 이것을 다시 띄운다
    appExe: () => env.DROIDLENS_SHELL_EXE || '',
    // 자동 설치는 Rust 를 self-update 기능으로 만든 빌드에서만 한다(껍데기가 DROIDLENS_SELF_UPDATE=1 을 넘김).
    // Tauri 앱을 실제로 배포하기 전까지는 이 기능을 끈 채로 만든다(#190)
    selfUpdateBlocked: () => (env.DROIDLENS_SELF_UPDATE === '1' ? undefined : TAURI_NO_INSTALL),
    quit: () => out.json({ t: 'quit' }),
  };

  return { host, handlers, settle, failAll };
}
