/** 렌더러 ↔ 껍데기 사이의 채널 목록 (#190) */

/**
 * 렌더러가 부를 수 있는 채널. 화면(renderer/src/api.ts)이 실제로 쓰는 것만 열어 둔다.
 * 메인에 handle 을 추가하고 화면에서 쓰려면 여기에도 넣어야 한다 (빠뜨리면 '허용되지 않은 채널' 에러).
 * Electron preload 와 Tauri 껍데기가 같이 쓴다 (#190). 목록 = main/ipc 의 등록 처리기는 check-host.sh 가 본다(docs/RULES.md 14번)
 */
export const INVOKE_CHANNELS = [
  'adbStatus', 'agentStart', 'agentStatus', 'agentStop', 'analyzeLibraries', 'appInfo', 'appVersion', 'avds', 'avdStart', 'avdStop', 'baselineAccept',
  'bringToFront', 'chatConfirm', 'chatSend', 'chatStatus', 'chatStop', 'copy', 'crashes', 'currentScreen', 'deeplink', 'deviceInfo', 'devices',
  'explore', 'exploreStop', 'graphChecks', 'graphExport', 'graphGet', 'graphImage', 'graphImport', 'graphNavigate', 'graphRecord', 'graphRecordHere',
  'graphReset', 'home', 'installAgents', 'integration', 'key', 'langGet', 'launch', 'logcatStart', 'logcatStop', 'longPress', 'mirrorStart',
  'mirrorStop', 'openExternal', 'openPath', 'packages', 'perfResetFrames',
  'qaCaseAllow', 'qaCaseUpdate', 'qaConfirm', 'qaExtract', 'qaJob', 'qaPlanCreate', 'qaPlanDelete', 'qaPlanDeleteInfo', 'qaPlanGet', 'qaPlanRename', 'qaPaymentTest', 'qaPlans', 'qaReport', 'qaRun', 'qaRunExport', 'qaRunGet', 'qaRunIndex', 'qaRunPreview', 'qaTcImport', 'qaTcImportBackup', 'qaTcPreview', 'qaTcUndo',
  'qaSelect', 'qaSourceLink', 'qaSourcePick', 'qaStop', 'perfSample', 'perfStartup', 'platform', 'recordStart', 'recordStatus', 'recordStop', 'registerMcp', 'reveal',
  'saveScreenshot', 'scenarioDelete', 'scenarioImage', 'scenarios', 'screenshot', 'screenshotPng', 'scriptDelete', 'scriptRead',
  'scriptRun', 'scriptsList', 'scriptStop', 'scriptWrite', 'sdk', 'sdkApps', 'setAdbPath', 'setClaudeConfigDir', 'setLang', 'setTheme', 'snapshot', 'stop', 'swipe', 'tap',
  'themeGet', 'typeText', 'updateCheck', 'updateInstall',
] as const;
export type InvokeChannel = (typeof INVOKE_CHANNELS)[number];
/** 메인이 보내는 이벤트 채널 */
export const EVENT_CHANNELS = [
  'chat:event', 'logcat', 'logcat:closed', 'mcp:migrated', 'mirror:closed', 'mirror:packet', 'mirror:session', 'progress', 'qa:event', 'script:progress', 'update:progress',
] as const;
export type EventChannel = (typeof EVENT_CHANNELS)[number];
/** 껍데기가 직접 보내는 이벤트(Tauri: sidecar 가 다시 떴거나 못 뜸). main 처리기가 보내는 것이 아니라 위 목록과 따로 둔다 */
export const SHELL_EVENT_CHANNELS = ['sidecar:failed', 'sidecar:restarted'] as const;

const invokeSet: ReadonlySet<string> = new Set(INVOKE_CHANNELS);
const eventSet: ReadonlySet<string> = new Set([...EVENT_CHANNELS, ...SHELL_EVENT_CHANNELS]);
export const isInvokeChannel = (c: unknown): c is InvokeChannel => typeof c === 'string' && invokeSet.has(c);
export const isEventChannel = (c: unknown): c is EventChannel => typeof c === 'string' && eventSet.has(c);
