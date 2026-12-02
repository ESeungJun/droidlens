/** 테마·언어 설정 값. main(설정 파일 검사)과 화면(저장 값 검사)이 같은 판정을 쓴다 (#190 4단계) */
export type ThemeSetting = 'light' | 'dark' | 'system';
export type LangSetting = 'ko' | 'en' | 'system';

export const isThemeSetting = (v: unknown): v is ThemeSetting => v === 'light' || v === 'dark' || v === 'system';
export const isLangSetting = (v: unknown): v is LangSetting => v === 'ko' || v === 'en' || v === 'system';
