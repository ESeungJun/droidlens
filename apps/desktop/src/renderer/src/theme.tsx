import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';

/**
 * 화면 테마 (라이트·다크). 고른 값을 main 에 알리면 main 이 nativeTheme.themeSource 를 바꾸고,
 * 그 값이 렌더러의 prefers-color-scheme 으로 들어와 tokens.css 의 색이 바뀐다.
 * 그래서 파일 대화상자 같은 OS 화면도 같은 테마가 되고, 다음 실행은 JS 가 돌기 전 첫 화면부터 맞는 색으로 뜬다.
 * 'system' 이면 OS 설정을 따라간다.
 */
export type Theme = 'light' | 'dark';
export type ThemeSetting = Theme | 'system';

const KEY = 'droidlens.theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');

const isSetting = (v: unknown): v is ThemeSetting => v === 'light' || v === 'dark' || v === 'system';

/** 화면이 기억한 값. 없으면 null (처음 실행이거나 Tauri 로 옮겨 저장소가 비었을 때) */
function readStored(): ThemeSetting | null {
  try {
    const v = localStorage.getItem(KEY);
    if (isSetting(v)) return v;
  } catch {
    /* 저장소를 못 쓰면 main 의 값을 따른다 */
  }
  return null;
}

function store(s: ThemeSetting): void {
  try {
    localStorage.setItem(KEY, s);
  } catch {
    /* 이번 실행 동안만 적용 */
  }
}

interface ThemeState {
  /** 지금 화면에 적용된 테마 (CSS 와 같은 값) */
  theme: Theme;
  setting: ThemeSetting;
  setSetting(s: ThemeSetting): void;
}

const ThemeCtx = createContext<ThemeState>({ theme: 'dark', setting: 'system', setSetting: () => undefined });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [stored] = useState(readStored);
  const [setting, setSettingState] = useState<ThemeSetting>(stored ?? 'system');
  // 화면이 기억한 값이 없으면 main 이 설정 파일에서 읽은 값을 먼저 받아 온 뒤에 맞춘다(받기 전에 'system' 을 보내 덮어쓰지 않게)
  const [synced, setSynced] = useState(stored !== null);
  const chose = useRef(false);
  const [dark, setDark] = useState(media.matches);

  useEffect(() => {
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    media.addEventListener('change', on);
    return () => media.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    if (synced) return;
    api
      .themeGet()
      .then((t) => {
        // 답이 오기 전에 사용자가 직접 골랐으면 그 값을 둔다
        if (isSetting(t) && !chose.current) {
          setSettingState(t);
          store(t);
        }
        setSynced(true);
      })
      // 못 받았으면 main 에 아무것도 보내지 않는다(설정 파일의 테마를 'system' 으로 덮어쓰지 않게). 사용자가 고르면 그때 보낸다
      .catch(() => undefined);
  }, [synced]);

  // 시작할 때도 보내서 main 에 저장된 값과 맞춘다 (같으면 main 이 아무것도 하지 않음)
  useEffect(() => {
    if (synced) api.setTheme(setting).catch(() => undefined);
  }, [setting, synced]);

  const setSetting = useCallback((s: ThemeSetting) => {
    chose.current = true;
    setSettingState(s);
    setSynced(true);
    store(s);
  }, []);

  const theme: Theme = dark ? 'dark' : 'light';
  const value = useMemo(() => ({ theme, setting, setSetting }), [theme, setting, setSetting]);
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
