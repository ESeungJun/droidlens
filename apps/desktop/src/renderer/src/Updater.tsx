import { useCallback, useEffect, useState } from 'react';
import { api, type UpdateInfo } from './api';
import { useT } from './i18n';

/** 시작할 때 확인이 실패하면 다시 해 보는 간격 */
const STARTUP_RETRY_MS = [60_000, 5 * 60_000];

/** 업데이트 확인·설치 상태 (시작 시 + 6시간마다 확인) */
export function useUpdater() {
  const t = useT();
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ p: number; message: string } | null>(null);

  const check = useCallback(async (): Promise<boolean> => {
    setChecking(true);
    setError(null);
    try {
      setInfo(await api.updateCheck());
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    // 시작할 때 확인이 실패하면(네트워크가 아직 안 붙은 경우 등) 1분, 5분 뒤 두 번까지 다시 해 본다
    const retries: ReturnType<typeof setTimeout>[] = [];
    let alive = true;
    const first = async (left: number[]) => {
      if ((await check()) || !alive || !left.length) return;
      retries.push(setTimeout(() => void first(left.slice(1)), left[0]));
    };
    void first(STARTUP_RETRY_MS);
    const t = setInterval(check, 6 * 3600_000);
    return () => {
      alive = false;
      retries.forEach(clearTimeout);
      clearInterval(t);
    };
  }, [check]);

  useEffect(() => api.onUpdateProgress(setProgress), []);

  const install = useCallback(async () => {
    if (!info?.available || progress) return; // 이미 받는 중이면 다시 시작하지 않는다
    if (!info.canInstall) {
      setError(info.reason ?? t('자동 설치를 할 수 없습니다'));
      return;
    }
    const notes = (info.notes ?? '').split('\n').filter(Boolean).slice(0, 8).join('\n');
    if (!window.confirm(`${t('DroidLens {version}로 업데이트할까요?', { version: info.latest })}\n${t('앱이 다시 시작됩니다.')}\n\n${notes}`)) return;
    setProgress({ p: 0, message: t('준비 중…') });
    try {
      await api.updateInstall(info);
    } catch (e) {
      setProgress(null);
      setError((e as Error).message);
    }
  }, [info, progress, t]);

  return { info, checking, error, progress, check, install };
}

/**
 * 마지막 Electron 안내판 (#190 5단계). 새 앱(Tauri) 릴리스가 나오면 내려받기 페이지로 안내하고 옛 앱 지우기를 알린다.
 * 닫으면 이번 실행 동안만 숨긴다
 */
export function FarewellBanner({ u }: { u: ReturnType<typeof useUpdater> }) {
  const t = useT();
  const [closed, setClosed] = useState(false);
  const farewell = u.info?.farewell;
  if (!farewell || closed) return null;
  const url = farewell.url;
  return (
    <div className="farewell" role="status">
      <strong>{t('새 DroidLens 를 내려받아 주세요')}</strong>
      <span>{t('이 앱은 더 이상 업데이트되지 않아요. 새 앱({version})을 내려받아 설치해 주세요.', { version: u.info?.latest ?? '' })}</span>
      {farewell.os === 'win' ? (
        <>
          <span>{t('새 앱은 다른 폴더에 설치돼요. 설치한 뒤 옛 앱은 지워 주세요.')}</span>
          <span className="mono faint">{t('옛 앱: {path}', { path: '%LOCALAPPDATA%\\Programs\\droidlens' })}</span>
          <span className="mono faint">{t('새 앱: {path}', { path: '%LOCALAPPDATA%\\DroidLens' })}</span>
        </>
      ) : (
        <span>{t('응용 프로그램 폴더의 DroidLens 를 새 앱으로 덮어쓰면 옛 앱은 남지 않아요.')}</span>
      )}
      <div className="farewell-actions">
        <button className="btn sm primary" onClick={() => api.openExternal(url)}>{t('내려받기 페이지 열기')}</button>
        <button className="btn sm" onClick={() => setClosed(true)}>{t('닫기')}</button>
      </div>
    </div>
  );
}

/** 상단 바: 새 버전이 있을 때만 보이는 버튼 */
export function UpdateButton({ u }: { u: ReturnType<typeof useUpdater> }) {
  const t = useT();
  if (u.progress) {
    return (
      <span className="pill accent" title={u.progress.message}>
        ⬆ {Math.round(u.progress.p * 100)}% {t(u.progress.message)}
      </span>
    );
  }
  if (!u.info?.available || u.info.farewell) return null; // 안내판이면 설치 버튼 대신 띠(FarewellBanner)가 안내한다
  // 설치에 실패하면 설정 탭을 열지 않아도 알 수 있게 버튼에 표시하고 이유는 툴팁으로 보여 준다
  const title = u.error ? t(u.error) : u.info.canInstall ? t('클릭하면 내려받아 설치하고 다시 시작합니다') : u.info.reason && t(u.info.reason);
  return (
    <button className="btn sm primary" onClick={u.install} title={title}>
      {u.error ? '⚠' : '⬆'} {t('업데이트 {version}', { version: u.info.latest })}
    </button>
  );
}
