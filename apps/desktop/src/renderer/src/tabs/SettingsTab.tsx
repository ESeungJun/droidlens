import { useEffect, useState } from 'react';
import { api, type AdbStatus, type Integration } from '../api';
import { useApp } from '../App';
import type { useUpdater } from '../Updater';
import { useI18n, type LangSetting } from '../i18n';
import { useTheme, type ThemeSetting } from '../theme';
import { DeviceSetup } from '../DeviceSetup';

const REPO = 'https://github.com/ESeungJun/droidlens';

// 앱 실행 중 한 번 조회한 결과. 탭을 다시 열 때마다 adb·Claude Code 를 새로 찾지 않고, 항목별 ↻ 로만 다시 조회한다
const cache: { adb?: AdbStatus; integ?: Integration; version?: string; home?: string } = {};

export function SettingsTab({ onAdbChange, updater }: { onAdbChange?(s: AdbStatus): void; updater: ReturnType<typeof useUpdater> }) {
  const { run, toast } = useApp();
  const { t, setting, setSetting } = useI18n();
  const theme = useTheme();
  const [adb, setAdb] = useState<AdbStatus | null>(cache.adb ?? null);
  const [adbPath, setAdbPath] = useState('');
  const [cfgDir, setCfgDir] = useState<string | null>(null);
  const [integ, setInteg] = useState<Integration | null>(cache.integ ?? null);
  const [version, setVersion] = useState(cache.version ?? '');
  const [busy, setBusy] = useState('');
  const [home, setHome] = useState(cache.home ?? '');
  const [checking, setChecking] = useState<{ adb?: boolean; integ?: boolean }>({});
  // 조회가 실패하면 '확인 중'에 머물지 않고 실패로 표시한다
  const [failed, setFailed] = useState<{ adb?: boolean; integ?: boolean }>({});

  const loadAdb = async () => {
    setChecking((c) => ({ ...c, adb: true }));
    const a = await run(api.adbStatus());
    setChecking((c) => ({ ...c, adb: false }));
    setFailed((f) => ({ ...f, adb: !a }));
    if (a) {
      cache.adb = a;
      setAdb(a);
      onAdbChange?.(a);
    }
  };
  const loadInteg = async () => {
    setChecking((c) => ({ ...c, integ: true }));
    const i = await run(api.integration());
    setChecking((c) => ({ ...c, integ: false }));
    setFailed((f) => ({ ...f, integ: !i }));
    if (i) {
      cache.integ = i;
      setInteg(i);
    }
  };
  useEffect(() => {
    if (!cache.adb) loadAdb();
    if (!cache.integ) loadInteg();
    if (cache.version === undefined) api.appVersion().then((v) => setVersion((cache.version = v))).catch(() => undefined);
    if (cache.home === undefined) api.home().then((h) => setHome((cache.home = h))).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pending = (key: 'adb' | 'integ') =>
    failed[key] && !checking[key] ? <span className="error">{t('확인 실패 — ↻ 로 다시 시도하세요')}</span> : <span className="muted">{t('확인 중…')}</span>;

  const refresh = (key: 'adb' | 'integ', onClick: () => void) => (
    <button className="btn sm" style={{ float: 'right', marginTop: -4 }} disabled={checking[key]} onClick={onClick} title={t('다시 확인')}>
      {checking[key] ? t('확인 중…') : '↻'}
    </button>
  );

  const saveAdb = async () => {
    const r = await run(api.setAdbPath(adbPath.trim()));
    if (r) {
      toast(r.ok ? t('adb {version} 연결됨', { version: r.version ?? '' }) : t('adb 실행 실패: {error}', { error: r.error ?? '' }), !r.ok);
      loadAdb();
    }
  };

  const saveCfgDir = async () => {
    const v = (cfgDir ?? integ?.configDirSetting ?? '').trim();
    if ((await run(api.setClaudeConfigDir(v))) === undefined) return;
    toast(v ? t('Claude Code 설정 폴더를 바꿨습니다') : t('기본 설정 폴더를 씁니다'));
    setCfgDir(null);
    loadInteg();
  };

  const register = async () => {
    setBusy('mcp');
    const r = await run(api.registerMcp());
    setBusy('');
    if (r !== undefined) toast('Claude Code에 droidlens MCP를 등록했습니다. Claude Code를 재시작하세요.');
    loadInteg();
  };

  const agents = async () => {
    setBusy('agents');
    const r = await run(api.installAgents());
    setBusy('');
    if (r) toast(t('에이전트 {n}개 설치: {list}', { n: r.length, list: r.join(', ') }));
    loadInteg();
  };

  return (
    <div className="scroll">
      <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))' }}>
        <div className="card">
          <h5>adb {refresh('adb', loadAdb)}</h5>
          {!adb ? (
            <p>{pending('adb')}</p>
          ) : adb.ok ? (
            <p>
              <span className="pill accent">{t('연결됨')}</span> <span className="mono">adb {adb.version}</span>
              <br />
              <span className="faint mono" style={{ fontSize: 11 }}>{adb.path}</span>
            </p>
          ) : (
            <div>
              <p className="error">{t('adb를 찾지 못했습니다.')}</p>
              <p className="muted" style={{ fontSize: 12 }}>
                {t('Android Studio를 설치했거나, 아래 중 하나로 platform-tools를 설치하세요.')}
              </p>
              <pre className="mono card" style={{ fontSize: 11, whiteSpace: 'pre-wrap' }}>
{`macOS   brew install --cask android-platform-tools
Windows winget install Google.PlatformTools
Linux   sudo apt install adb`}
              </pre>
            </div>
          )}
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <input className="input" style={{ flex: 1 }} placeholder={t('adb 경로 직접 지정 (비우면 자동 탐색)')} value={adbPath} onChange={(e) => setAdbPath(e.target.value)} />
            <button className="btn" onClick={saveAdb}>{t('저장')}</button>
          </div>
          <details style={{ marginTop: 8 }}>
            <summary className="faint" style={{ cursor: 'pointer', fontSize: 12 }}>{t('탐색 순서')}</summary>
            <div className="mono faint" style={{ fontSize: 11 }}>{adb?.candidates?.map((c) => <div key={c}>{c}</div>)}</div>
          </details>
        </div>

        <div className="card">
          <h5>{t('Claude Code 연동')} {refresh('integ', loadInteg)}</h5>
          <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
            {t('DroidLens MCP 서버를 Claude Code에 등록하면, 에이전트가 기기를 직접 조작하고 시나리오를 검증할 수 있습니다. 별도 Node 설치 없이 이 앱에 내장된 런타임으로 동작합니다.')}
          </p>
          <div className="kv" style={{ marginBottom: 8 }}>
            <span>Claude Code</span>
            <span>{!integ ? pending('integ') : integ.claudeVersion ?? <span className="error">{t('찾지 못함')}</span>}</span>
            <span>{t('로그인')}</span>
            <span>{!integ ? pending('integ') : <AuthState a={integ.auth} />}</span>
            <span>{t('설정 폴더')}</span>
            <span className="mono" style={{ fontSize: 11 }}>{!integ ? pending('integ') : integ.configDir}</span>
            <span>{t('MCP 등록')}</span>
            <span>{!integ ? pending('integ') : integ.registered ? <span style={{ color: 'var(--accent)' }}>{t('등록됨')}</span> : t('미등록')}</span>
            <span>{t('MCP 스크립트')}</span>
            <span style={{ fontSize: 11 }}>{!integ ? pending('integ') : integ.mcpScriptExists ? integ.mcpScript : <span className="error">{t('없음 (pnpm build 필요)')}</span>}</span>
          </div>
          {integ && (integ.auth.state === 'none' || integ.auth.state === 'expired') && (
            <div className="qa-ask" style={{ marginBottom: 10 }}>
              <b>{t('앱이 쓰는 Claude Code 로그인이 끊겼습니다.')}</b>
              <div className="faint" style={{ marginTop: 4 }}>
                {t('터미널에서 아래 명령으로 다시 로그인한 뒤 ↻ 를 눌러 주세요. 터미널마다 설정 폴더가 다르면 아래 "설정 폴더"에 로그인된 폴더를 넣어도 됩니다.')}
              </div>
              <pre className="mono" style={{ fontSize: 11, whiteSpace: 'pre-wrap', wordBreak: 'break-all', margin: '6px 0' }}>{integ.loginCommand}</pre>
              <div className="qa-row">
                <button className="btn sm primary" onClick={() => api.copy(integ.loginCommand).then(() => toast(t('명령을 복사했습니다')))}>
                  {t('로그인 명령 복사')}
                </button>
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder={t('Claude Code 설정 폴더 (비우면 기본)')}
              value={cfgDir ?? integ?.configDirSetting ?? ''}
              onChange={(e) => setCfgDir(e.target.value)}
            />
            <button className="btn" disabled={cfgDir === null} onClick={saveCfgDir}>{t('저장')}</button>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={!integ?.claudeVersion || busy === 'mcp'} onClick={register}>
              {busy === 'mcp' ? t('등록 중…') : integ?.registered ? t('MCP 다시 등록') : t('MCP 자동 등록')}
            </button>
            <button className="btn" onClick={() => integ && api.copy(integ.command).then(() => toast('명령을 복사했습니다'))}>
              {t('등록 명령 복사')}
            </button>
          </div>
          {integ && <pre className="mono" style={{ fontSize: 10.5, whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: 'var(--fg-faint)' }}>{integ.command}</pre>}

          <h5 style={{ marginTop: 14 }}>{t('전용 에이전트')}</h5>
          {integ?.agents.map((a) => (
            <div key={a.file} className="mono" style={{ fontSize: 12 }}>
              {a.installed ? '✓' : '·'} {a.file.replace('.md', '')}
            </div>
          ))}
          <div style={{ display: 'flex', gap: 6, marginTop: 8, alignItems: 'center' }}>
            <button className="btn" disabled={busy === 'agents'} onClick={agents}>
              {integ?.agents.every((a) => a.installed) ? t('에이전트 업데이트') : t('에이전트 설치')}
            </button>
            <span className="faint mono" style={{ fontSize: 11 }}>{integ?.agentsDir}</span>
          </div>
        </div>

        <div className="card">
          <h5>DroidLens</h5>
          <div className="kv">
            <span>{t('버전')}</span>
            <span>{version}</span>
            <span>{t('데이터 폴더')}</span>
            <span>{home}</span>
          </div>
          <h5 style={{ marginTop: 14 }}>{t('언어')}</h5>
          <select className="input" value={setting} onChange={(e) => setSetting(e.target.value as LangSetting)}>
            <option value="system">{t('시스템 기본')}</option>
            <option value="ko">한국어</option>
            <option value="en">English</option>
          </select>
          <h5 style={{ marginTop: 14 }}>{t('테마')}</h5>
          <select className="input" value={theme.setting} onChange={(e) => theme.setSetting(e.target.value as ThemeSetting)}>
            <option value="system">{t('시스템 기본')}</option>
            <option value="light">{t('라이트')}</option>
            <option value="dark">{t('다크')}</option>
          </select>
          <h5 style={{ marginTop: 14 }}>{t('업데이트')}</h5>
          <div style={{ fontSize: 12 }}>
            {updater.checking
              ? t('확인 중…')
              : updater.info
                ? updater.info.available
                  ? <span style={{ color: 'var(--accent)' }}>{t('새 버전 {latest} 있음 (현재 {current})', { latest: updater.info.latest, current: updater.info.current })}</span>
                  : t('최신 버전입니다 ({current})', { current: updater.info.current })
                : '-'}
            {updater.progress && <div className="mono" style={{ marginTop: 4 }}>{Math.round(updater.progress.p * 100)}% {t(updater.progress.message)}</div>}
            {(updater.error || (updater.info?.available && !updater.info.canInstall)) && (
              <div className="error" style={{ marginTop: 4 }}>{t(updater.error ?? updater.info?.reason ?? '')}</div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
            {updater.info?.farewell ? (
              <button className="btn primary" onClick={() => api.openExternal(updater.info!.farewell!.url)}>{t('내려받기 페이지 열기')}</button>
            ) : updater.info?.available && (
              <button className="btn primary" disabled={!!updater.progress} onClick={updater.install}>⬆ {t('{version} 설치하고 다시 시작', { version: updater.info.latest })}</button>
            )}
            <button className="btn" disabled={updater.checking} onClick={updater.check}>{t('새 버전 확인')}</button>
            <button className="btn" onClick={() => api.openPath(home)}>{t('데이터 폴더 열기')}</button>
            <button className="btn" onClick={() => api.openExternal(REPO)}>GitHub</button>
          </div>
        </div>
        <DeviceSetup />
      </div>
    </div>
  );
}

/** 로그인 상태 한 줄 (#120). 메일·조직은 보이지 않고 방식·구독·유지 기한만 */
function AuthState({ a }: { a: Integration['auth'] }) {
  const { t } = useI18n();
  if (a.state === 'none') return <span className="error">{t('로그인 안 됨')}</span>;
  if (a.state === 'expired') return <span className="error">{t('로그인 만료')}</span>;
  if (a.state === 'unknown') return <span className="muted">{t('확인할 수 없음')}</span>;
  const extra = [a.method, a.plan].filter(Boolean).join(', ');
  return (
    <span>
      <span style={{ color: 'var(--accent)' }}>{t('로그인됨')}</span>
      {extra && <span className="faint"> ({extra})</span>}
      {a.expiresAt && <div className="faint" style={{ fontSize: 11 }}>{t('{date}까지 유지', { date: new Date(a.expiresAt).toLocaleDateString() })}</div>}
    </span>
  );
}
