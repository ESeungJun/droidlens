import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import * as dl from '@droidlens/core';
import { claudeAuthStatus, claudeConfigDir, claudeProcessEnv, resolveClaude } from '../claude';
import { adb, agentsSrc, dev, mcpScript, readConfig, resetAdb, send, updateConfig, type Handle } from '../context';
import { host, isExternalUrl, isThemeSource } from '../host';
import { mcpAddArgs as mcpArgs, mcpNeedsMove, mcpRestoreArgs, mcpSkipReason } from '../mcp-command';
import { isLangSetting } from '../../shared/setting-values';
import { winShellCommand } from '../win-cmd';
import { checkForUpdate, currentVersion, installUpdate, type UpdateInfo } from '../updater';

/** 설정 탭: 앱 버전·업데이트·adb 경로·테마·Claude Code 연동(MCP·에이전트 설치)·온디바이스 에이전트·클립보드·외부 링크 */

const run = promisify(execFile);
/** Claude Code 설정 폴더 (#120): 고른 폴더가 있으면 그 안, 없으면 기본 ~/.claude 와 ~/.claude.json */
const agentsDst = (dir?: string) => (dir ? join(dir, 'agents') : join(homedir(), '.claude', 'agents'));
const globalConfigFile = (dir?: string) => (dir ? join(dir, '.claude.json') : join(homedir(), '.claude.json'));
const q = (s: string) => (process.platform === 'win32' ? `"${s}"` : `'${s.replace(/'/g, `'\\''`)}'`);

/** Electron 은 앱 실행 파일을 Node 로, Tauri 는 묶은 node(sidecar 의 process.execPath)로 MCP 서버를 띄운다 (#190) */
function mcpAddArgs(): string[] {
  return mcpArgs({ execPath: process.execPath, script: mcpScript(), electron: host().kind === 'electron' });
}

/** GUI 앱은 로그인 셸 PATH를 못 받으므로 로그인 셸을 거쳐 claude를 실행한다 */
async function runClaude(args: string[]): Promise<string> {
  // claude 위치·PATH는 resolveClaude()가 로그인 셸에서 한 번만 찾아 캐시한다 (매번 로그인 셸을 띄우면 수 초씩 걸림)
  const c = await resolveClaude();
  const env = await claudeProcessEnv(c);
  if (process.platform === 'win32') {
    // claude.cmd 는 셸로 실행해야 하는데, shell 모드에서는 Node 가 인자를 그대로 이어 붙인다.
    // 공백 경로나 사용자 폴더 이름의 & ^ % 가 깨지거나 다른 명령으로 읽히지 않게 이스케이프한다(win-cmd.ts)
    const w = winShellCommand(c.bin, args);
    const { stdout } = await run(w.command, w.args, { timeout: 30_000, env, shell: true });
    return stdout;
  }
  const { stdout } = await run(c.bin, args, { timeout: 30_000, env });
  return stdout;
}

/** user 범위에 등록된 droidlens MCP 항목. `claude mcp list`는 등록된 서버를 하나씩 띄워 검사해 느리므로 설정 파일을 직접 읽는다 */
async function droidlensEntry(dir?: string): Promise<unknown> {
  try {
    const cfg = JSON.parse(await readFile(globalConfigFile(dir), 'utf8')) as { mcpServers?: Record<string, unknown> };
    return cfg.mcpServers?.droidlens;
  } catch {
    return undefined;
  }
}

async function registerMcp(): Promise<string> {
  await runClaude(['mcp', 'remove', '--scope', 'user', 'droidlens']).catch(() => undefined);
  return runClaude(mcpAddArgs());
}

/**
 * Tauri 앱이 처음 뜰 때: MCP 가 옛 Electron 실행 파일로 등록돼 있으면 묶은 node 로 다시 등록하고 화면에 알린다 (#190).
 * Tauri 실행 파일은 Node 가 아니라 옛 등록으로는 MCP 서버가 뜨지 않는다. 개발 실행·Electron 에서는 하지 않는다
 */
export async function moveMcpRegistration(): Promise<boolean> {
  if (host().kind !== 'tauri' || !host().isPackaged()) return false;
  const skip = mcpSkipReason(process.execPath);
  if (skip) {
    console.warn(skip);
    return false;
  }
  const old = await droidlensEntry(await claudeConfigDir());
  if (!mcpNeedsMove(old, process.execPath)) return false;
  // claude 를 못 찾으면 옛 등록을 지우지 않는다(지운 뒤 다시 등록하지 못하면 연동이 사라진다)
  await resolveClaude();
  await runClaude(['mcp', 'remove', '--scope', 'user', 'droidlens']).catch(() => undefined);
  try {
    await runClaude(mcpAddArgs());
  } catch (e) {
    // 새로 등록하지 못하면 읽어 둔 옛 항목으로 되돌린다(사용자가 누르지 않은 자동 동작이라 조용히 사라지면 알아채기 어렵다)
    const back = mcpRestoreArgs(old);
    if (back) await runClaude(back).catch((e2) => console.warn('MCP 옛 등록 되돌리기 실패', e2));
    throw e;
  }
  send('mcp:migrated', {});
  return true;
}

export function register(handle: Handle): void {
  handle('appVersion', async () => currentVersion());
  handle('platform', async () => ({ platform: process.platform, arch: process.arch }));
  handle('updateCheck', () => checkForUpdate());
  handle('updateInstall', async (info: UpdateInfo) => {
    // 렌더러가 넘긴 정보 대신 다시 확인한 결과로 설치한다 (다운로드 URL을 렌더러에서 받지 않음)
    const fresh = await checkForUpdate();
    if (!fresh.available || fresh.latest !== info.latest) throw new Error('설치할 업데이트가 없습니다');
    // 로그·미러·대화는 설치를 예약한 뒤 app.quit() 의 종료 정리(stopAll)에서 멈춘다. 다운로드가 실패하면 그대로 쓸 수 있다
    await installUpdate(fresh, (p, message) => send('update:progress', { p, message }));
  });
  handle('adbStatus', async () => ({ ...(await adb().version()), candidates: dl.adbCandidates() }));
  handle('setAdbPath', async (p: string) => {
    // 여기 등록한 파일은 앱이 계속 실행하므로 adb 실행 파일 경로만 받는다 (비우면 자동 탐색)
    if (p && !(isAbsolute(p) && /^adb(\.exe)?$/i.test(basename(p)))) throw new Error('adb 실행 파일의 전체 경로를 입력하세요 (파일 이름이 adb 또는 adb.exe)');
    await updateConfig({ adbPath: p || undefined });
    return resetAdb().version();
  });
  // 설정 파일(~/.droidlens/config.json)에 저장된 테마. 화면이 기억한 값이 없을 때(Tauri 로 처음 옮긴 때 등) 이 값을 따른다
  handle('themeGet', async () => host().theme());
  handle('setTheme', async (t: unknown) => {
    if (!isThemeSource(t)) throw new Error('잘못된 테마');
    if (host().theme() === t) return;
    await host().setTheme(t);
    await updateConfig({ theme: t });
  });
  // 화면 언어도 설정 파일에 둔다. 화면 저장소만 쓰면 Tauri 로 옮길 때 사라진다(테마와 같은 방식, #190)
  handle('langGet', async () => {
    const { lang } = await readConfig().catch(() => ({}) as Record<string, unknown>);
    return isLangSetting(lang) ? lang : null;
  });
  handle('setLang', async (l: unknown) => {
    if (!isLangSetting(l)) throw new Error('잘못된 언어');
    const { lang } = await readConfig().catch(() => ({}) as Record<string, unknown>);
    if (lang !== l) await updateConfig({ lang: l });
  });
  handle('integration', async () => {
    const src = agentsSrc();
    const agents = existsSync(src) ? (await readdir(src)).filter((f) => f.endsWith('.md')) : [];
    const dir = await claudeConfigDir();
    const { claudeConfigDir: chosen } = await readConfig().catch(() => ({}) as Record<string, unknown>);
    let claudeVersion: string | null = null;
    let auth: dl.ClaudeAuthStatus = { state: 'unknown' };
    const registered = !!(await droidlensEntry(dir));
    try {
      claudeVersion = (await resolveClaude()).version;
      auth = await claudeAuthStatus();
    } catch {
      /* claude CLI 없음 */
    }
    // 터미널에 붙여 넣을 명령도 앱과 같은 설정 폴더를 쓰게 한다
    const prefix = dir ? (process.platform === 'win32' ? `set "CLAUDE_CONFIG_DIR=${dir}" && ` : `CLAUDE_CONFIG_DIR=${q(dir)} `) : '';
    return {
      mcpScript: mcpScript(),
      mcpScriptExists: existsSync(mcpScript()),
      command: prefix + ['claude', ...mcpAddArgs()].map((a) => (/[\s'"]/.test(a) ? q(a) : a)).join(' '),
      claudeVersion,
      registered,
      agents: agents.map((f) => ({ file: f, installed: existsSync(join(agentsDst(dir), f)) })),
      agentsDir: agentsDst(dir),
      auth,
      configDir: auth.configDir ?? dir ?? join(homedir(), '.claude'),
      configDirSetting: typeof chosen === 'string' ? chosen : '',
      loginCommand: dl.claudeLoginCommand(dir, process.platform),
    };
  });
  handle('setClaudeConfigDir', async (p: unknown) => {
    // 비우면 기본 폴더. 있는 폴더의 전체 경로만 받는다 (claude 실행 환경 변수로 넘긴다)
    if (typeof p !== 'string') throw new Error('잘못된 요청입니다');
    const v = p.trim();
    if (v) {
      if (!isAbsolute(v) || /[\r\n\0]/.test(v)) throw new Error('설정 폴더의 전체 경로를 입력해 주세요');
      const st = await stat(v).catch(() => null);
      if (!st?.isDirectory()) throw new Error('그 경로에 폴더가 없습니다');
    }
    await updateConfig({ claudeConfigDir: v || undefined });
  });
  handle('registerMcp', () => registerMcp());
  handle('installAgents', async () => {
    const dst = agentsDst(await claudeConfigDir());
    await mkdir(dst, { recursive: true });
    const files = (await readdir(agentsSrc())).filter((f) => f.endsWith('.md'));
    for (const f of files) await copyFile(join(agentsSrc(), f), join(dst, f));
    return files;
  });
  handle('copy', async (t: string) => host().copyText(t));
  handle('openExternal', async (url: string) => {
    if (isExternalUrl(url)) await host().openExternal(url);
  });

  // 온디바이스 에이전트
  handle('agentStatus', (s: string) => dl.agentStatus(dev(s)));
  handle('agentStart', async (s: string) => {
    await dl.ensureAgent(dev(s), { force: true });
    return dl.agentStatus(dev(s));
  });
  handle('agentStop', async (s: string) => {
    await dl.stopAgent(dev(s));
    return dl.agentStatus(dev(s));
  });
}
