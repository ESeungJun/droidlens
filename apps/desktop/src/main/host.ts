import type { EventChannel, InvokeChannel } from '../shared/channels';
import { isThemeSetting, type ThemeSetting } from '../shared/setting-values';
import type { ShellKind } from './update-steps';

/**
 * 껍데기(Electron·Tauri)가 IPC 처리기에 내주는 기능 (#190).
 * ipc/*.ts·context.ts·updater.ts 는 `electron` 을 직접 import 하지 않고 이 인터페이스만 쓴다(docs/RULES.md 13번).
 * 구현: Electron 은 host-electron.ts. 앱 입구(index.ts)가 시작할 때 setHost 로 넣는다.
 */

export type ThemeSource = ThemeSetting;
export type PathName = 'userData' | 'downloads' | 'home';
export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface Host {
  /** 어느 껍데기인지. 업데이트 설치·MCP 등록 명령이 다르다 */
  readonly kind: ShellKind;
  /**
   * 렌더러가 부르는 채널에 처리기를 건다. 응답 감싸기({ok,data}/{ok,error})는 context.handle 이 한다.
   * 메인 창이 아닌 곳(미리보기 창 등)에서 온 호출은 구현이 거절한다(#190)
   */
  handle(channel: InvokeChannel, fn: (...args: unknown[]) => Promise<unknown>): void;
  /** 렌더러로 이벤트를 보낸다. 창이 없으면 버린다 */
  send(channel: EventChannel, payload: unknown): void;

  /** 파일 열기 대화상자. 취소하면 빈 배열 */
  openFiles(o: { multiple?: boolean; filters: FileFilter[] }): Promise<string[]>;
  /** 파일 저장 대화상자. 취소하면 undefined */
  saveFile(o: { defaultPath: string; filters: FileFilter[] }): Promise<string | undefined>;
  /** 우리가 만든 html 파일을 권한 없는 미리보기 창으로 연다. 링크는 isExternalUrl 을 지난 것만 기본 브라우저로 */
  openPreview(file: string): Promise<void>;

  /** 기본 브라우저로 연다. 구현은 isExternalUrl 을 지나지 못한 주소를 거절한다 */
  openExternal(url: string): Promise<void>;
  /** 파일을 폴더 창에서 보여 준다 */
  showItemInFolder(path: string): Promise<void>;
  /** 기본 앱으로 연다. 실패하면 오류 글, 성공하면 빈 글 */
  openPath(path: string): Promise<string>;
  copyText(text: string): Promise<void>;

  /** 지금 테마(껍데기가 기억하는 값이라 기다리지 않는다) */
  theme(): ThemeSource;
  /** 테마를 바꾸고 창 배경도 맞춘다 */
  setTheme(t: ThemeSource): Promise<void>;

  path(name: PathName): string;
  version(): string;
  /** 설치된 앱으로 실행 중인지 (개발 실행이면 false) */
  isPackaged(): boolean;
  /** 번들 자원 폴더. 개발 실행이면 저장소 루트 */
  resourcesRoot(): string;
  /** 앱 프로세스 번호. 업데이트 설치는 이 프로세스가 끝난 뒤 앱을 바꾼다(Electron 은 지금 프로세스, Tauri 는 Rust 껍데기) */
  appPid(): number;
  /** 앱 실행 파일 경로(Electron 은 지금 실행 파일, Tauri 는 Rust 껍데기 exe). Windows 설치가 실패하면 이것을 다시 띄운다 */
  appExe(): string;
  /** 이 껍데기가 업데이트 자동 설치를 막는 이유. 막지 않으면 undefined (Tauri 는 self-update 기능을 켜고 만든 빌드에서만 설치한다, #190) */
  selfUpdateBlocked(): string | undefined;
  quit(): void;
}

/**
 * 기본 브라우저로 넘겨도 되는 주소인지. 껍데기 밖으로 나가는 주소 검사는 여기 하나만 쓴다(#190).
 * https 만 받는다. 사용자·계정 정보가 들어간 주소(user:pass@)는 받지 않는다
 */
export function isExternalUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 2048) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && !!u.hostname;
  } catch {
    return false;
  }
}

let current: Host | null = null;

export function setHost(h: Host): void {
  current = h;
}

export function host(): Host {
  if (!current) throw new Error('Host 가 아직 없습니다 (앱 입구에서 setHost 를 먼저 부르세요)');
  return current;
}

export const isThemeSource = isThemeSetting;
