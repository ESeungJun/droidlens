import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 화면 저장소(localStorage)와 설정 파일(main)에 함께 두는 설정 하나 (#190). 테마·언어가 쓴다.
 * - 화면이 기억한 값이 있으면 그 값으로 시작한다.
 * - 없으면(처음 실행이거나 Tauri 로 옮겨 저장소가 비었을 때) main 이 설정 파일에서 읽은 값을 받아 따른다.
 *   받기 전에 기본값을 보내 설정 파일을 덮어쓰지 않게, 받거나 사용자가 고른 뒤에만 main 에 알린다.
 * - 답이 오기 전에 사용자가 직접 골랐으면 그 값을 둔다. 못 받았으면 아무것도 보내지 않는다.
 */
export interface SyncedSetting<T extends string> {
  /** 화면 저장소 키 */
  key: string;
  isValid(v: unknown): v is T;
  /** 저장된 값이 어디에도 없을 때 */
  fallback: T;
  /** 설정 파일의 값 (없으면 null) */
  get(): Promise<unknown>;
  /** 설정 파일에 알린다 (같으면 main 이 쓰지 않는다) */
  set(v: T): Promise<unknown>;
}

function readStored<T extends string>(key: string, isValid: (v: unknown) => v is T): T | null {
  try {
    const v = localStorage.getItem(key);
    if (isValid(v)) return v;
  } catch {
    /* 저장소를 못 쓰면 설정 파일의 값을 따른다 */
  }
  return null;
}

function store(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* 이번 실행 동안만 적용 */
  }
}

export function useSyncedSetting<T extends string>(o: SyncedSetting<T>): [T, (v: T) => void] {
  const opts = useRef(o);
  opts.current = o;
  const [stored] = useState(() => readStored(o.key, o.isValid));
  const [setting, setSettingState] = useState<T>(stored ?? o.fallback);
  const [synced, setSynced] = useState(stored !== null);
  const chose = useRef(false);

  useEffect(() => {
    if (synced) return;
    const { get, isValid, key } = opts.current;
    get()
      .then((v) => {
        if (isValid(v) && !chose.current) {
          setSettingState(v);
          store(key, v);
        }
        setSynced(true);
      })
      .catch(() => undefined);
  }, [synced]);

  // 시작할 때도 보내서 설정 파일과 맞춘다. 마지막 Electron 버전이 이 값을 남겨야 Tauri 앱이 이어받는다
  useEffect(() => {
    if (synced) opts.current.set(setting).catch(() => undefined);
  }, [setting, synced]);

  const choose = useCallback((v: T) => {
    chose.current = true;
    setSettingState(v);
    setSynced(true);
    store(opts.current.key, v);
  }, []);

  return [setting, choose];
}
