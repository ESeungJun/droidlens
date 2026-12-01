/**
 * 껍데기(Electron·Tauri)가 IPC 처리기에 내주는 기능 (#190).
 * ipc/*.ts·context.ts·updater.ts 는 `electron` 을 직접 import 하지 않고 이 인터페이스만 쓴다(docs/RULES.md 13번).
 * 구현: Electron 은 host-electron.ts. 앱 입구(index.ts)가 시작할 때 setHost 로 넣는다.
 */

export type ThemeSource = 'system' | 'light' | 'dark';
export type PathName = 'userData' | 'downloads' | 'home';
export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface Host {
  /** 렌더러가 부르는 채널에 처리기를 건다. 응답 감싸기({ok,data}/{ok,error})는 context.handle 이 한다 */
  handle(channel: string, fn: (...args: unknown[]) => Promise<unknown>): void;
  /** 렌더러로 이벤트를 보낸다. 창이 없으면 버린다 */
  send(channel: string, payload: unknown): void;

  /** 파일 열기 대화상자. 취소하면 빈 배열 */
  openFiles(o: { multiple?: boolean; filters: FileFilter[] }): Promise<string[]>;
  /** 파일 저장 대화상자. 취소하면 undefined */
  saveFile(o: { defaultPath: string; filters: FileFilter[] }): Promise<string | undefined>;
  /** 우리가 만든 html 파일을 권한 없는 미리보기 창으로 연다. http(s) 링크는 기본 브라우저로 */
  openPreview(file: string): void;

  /** 기본 브라우저로 연다. 주소 확인은 부르는 쪽이 한다 */
  openExternal(url: string): Promise<void>;
  /** 파일을 폴더 창에서 보여 준다 */
  showItemInFolder(path: string): void;
  /** 기본 앱으로 연다. 실패하면 오류 글, 성공하면 빈 글 */
  openPath(path: string): Promise<string>;
  copyText(text: string): void;

  theme(): ThemeSource;
  /** 테마를 바꾸고 창 배경도 맞춘다 */
  setTheme(t: ThemeSource): void;

  path(name: PathName): string;
  version(): string;
  /** 설치된 앱으로 실행 중인지 (개발 실행이면 false) */
  isPackaged(): boolean;
  /** 번들 자원 폴더. 개발 실행이면 저장소 루트 */
  resourcesRoot(): string;
  quit(): void;
}

let current: Host | null = null;

export function setHost(h: Host): void {
  current = h;
}

export function host(): Host {
  if (!current) throw new Error('Host 가 아직 없습니다 (앱 입구에서 setHost 를 먼저 부르세요)');
  return current;
}

export const isThemeSource = (v: unknown): v is ThemeSource => v === 'system' || v === 'light' || v === 'dark';
