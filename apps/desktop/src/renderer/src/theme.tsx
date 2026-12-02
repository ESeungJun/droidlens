import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isThemeSetting, type ThemeSetting } from '../../shared/setting-values';
import { api } from './api';
import { useSyncedSetting } from './synced-setting';

/**
 * 화면 테마 (라이트·다크). 고른 값을 main 에 알리면 main 이 nativeTheme.themeSource 를 바꾸고,
 * 그 값이 렌더러의 prefers-color-scheme 으로 들어와 tokens.css 의 색이 바뀐다.
 * 그래서 파일 대화상자 같은 OS 화면도 같은 테마가 되고, 다음 실행은 JS 가 돌기 전 첫 화면부터 맞는 색으로 뜬다.
 * 'system' 이면 OS 설정을 따라간다.
 */
export type Theme = 'light' | 'dark';
export type { ThemeSetting };

const media = window.matchMedia('(prefers-color-scheme: dark)');

interface ThemeState {
  /** 지금 화면에 적용된 테마 (CSS 와 같은 값) */
  theme: Theme;
  setting: ThemeSetting;
  setSetting(s: ThemeSetting): void;
}

const ThemeCtx = createContext<ThemeState>({ theme: 'dark', setting: 'system', setSetting: () => undefined });

export function ThemeProvider({ children }: { children: ReactNode }) {
  // 화면이 기억한 값이 없으면 main 이 설정 파일에서 읽은 값을 따른다(synced-setting.ts)
  const [setting, setSetting] = useSyncedSetting<ThemeSetting>({
    key: 'droidlens.theme',
    isValid: isThemeSetting,
    fallback: 'system',
    get: api.themeGet,
    set: api.setTheme,
  });
  const [dark, setDark] = useState(media.matches);

  useEffect(() => {
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    media.addEventListener('change', on);
    return () => media.removeEventListener('change', on);
  }, []);

  const theme: Theme = dark ? 'dark' : 'light';
  const value = useMemo(() => ({ theme, setting, setSetting }), [theme, setting, setSetting]);
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
