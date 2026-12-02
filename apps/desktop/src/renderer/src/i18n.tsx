import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { en } from './locales/en';

/**
 * 화면 문구 번역. 한국어 원문을 그대로 키로 쓰고, 영어는 locales/en 사전에서 찾는다.
 * 사전에 없는 문구는 원문(한국어)으로 보여서 번역이 빠져도 화면이 깨지지 않는다.
 * 값 끼워 넣기: t('에이전트 {n}개 설치', { n: 2 })
 */
export type Lang = 'ko' | 'en';
export type LangSetting = Lang | 'system';

const KEY = 'droidlens.lang';

const systemLang = (): Lang => (navigator.language.toLowerCase().startsWith('ko') ? 'ko' : 'en');

/** 화면이 기억한 값. 없으면 null (처음 실행이거나 Tauri 로 옮겨 저장소가 비었을 때) */
function readStored(): LangSetting | null {
  try {
    const v = localStorage.getItem(KEY);
    if (isSetting(v)) return v;
  } catch {
    /* 저장소를 못 쓰면 설정 파일의 값을 따른다 */
  }
  return null;
}

const isSetting = (v: unknown): v is LangSetting => v === 'ko' || v === 'en' || v === 'system';

function store(s: LangSetting): void {
  try {
    localStorage.setItem(KEY, s);
  } catch {
    /* 이번 실행 동안만 적용 */
  }
}

export type Vars = Record<string, string | number>;

export function translate(lang: Lang, text: string, vars?: Vars): string {
  const s = lang === 'en' ? en[text] ?? text : text;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

interface I18n {
  lang: Lang;
  setting: LangSetting;
  setSetting(s: LangSetting): void;
  t(text: string, vars?: Vars): string;
}

const I18nCtx = createContext<I18n>({ lang: 'ko', setting: 'system', setSetting: () => undefined, t: (s) => s });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [stored] = useState(readStored);
  const [setting, setSettingState] = useState<LangSetting>(stored ?? 'system');
  // 화면이 기억한 값이 없으면 설정 파일(~/.droidlens/config.json)의 값을 받아 따른다(테마와 같은 방식, #190).
  // 받기 전에 'system' 을 보내 덮어쓰지 않게, 받거나 사용자가 고른 뒤에만 main 에 알린다
  const [synced, setSynced] = useState(stored !== null);
  const chose = useRef(false);
  const lang: Lang = setting === 'system' ? systemLang() : setting;

  useEffect(() => {
    if (synced) return;
    api
      .langGet()
      .then((l) => {
        if (isSetting(l) && !chose.current) {
          setSettingState(l);
          store(l);
        }
        setSynced(true);
      })
      .catch(() => undefined);
  }, [synced]);

  // 시작할 때도 보내서 설정 파일과 맞춘다(같으면 main 이 쓰지 않음). 마지막 Electron 버전이 이 값을 남겨야 Tauri 가 이어받는다
  useEffect(() => {
    if (synced) api.setLang(setting).catch(() => undefined);
  }, [setting, synced]);

  const setSetting = useCallback((s: LangSetting) => {
    chose.current = true;
    setSettingState(s);
    setSynced(true);
    store(s);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback((text: string, vars?: Vars) => translate(lang, text, vars), [lang]);
  const value = useMemo(() => ({ lang, setting, setSetting, t }), [lang, setting, setSetting, t]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export const useI18n = () => useContext(I18nCtx);
export const useT = () => useContext(I18nCtx).t;
