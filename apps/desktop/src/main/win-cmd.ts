/**
 * Windows 에서 cmd.exe(shell 모드)로 실행할 명령과 인자를 이스케이프한다 (#190 4단계).
 * Node 는 shell 모드에서 `cmd.exe /d /s /c "<명령> <인자…>"` 로 인자를 그대로 이어 붙이므로,
 * 사용자 폴더 이름에 & ^ % 같은 글자가 있으면 다른 명령으로 읽힌다. 모든 인자를 큰따옴표로 감싸고 cmd 특수 문자를 ^ 로 막는다.
 * npm 이 깐 claude.cmd 같은 배치 파일은 인자를 한 번 더 풀므로 두 번 막는다(cross-spawn 과 같은 규칙).
 */
const META = /([()\][%!^"`<>&|;, *?])/g;

function escapeCommand(c: string): string {
  return c.replace(META, '^$1');
}

function escapeArg(a: string, twice: boolean): string {
  // CommandLineToArgvW 규칙: 따옴표 앞 역슬래시와 끝 역슬래시는 두 배로, 따옴표는 \"
  let s = a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  s = `"${s}"`.replace(META, '^$1');
  return twice ? s.replace(META, '^$1') : s;
}

export function winShellCommand(bin: string, args: string[]): { command: string; args: string[] } {
  const twice = /\.(cmd|bat)$/i.test(bin);
  return { command: escapeCommand(bin), args: args.map((a) => escapeArg(a, twice)) };
}
