// 묶은 node 로 sidecar.mjs 를 띄워 ready 틀이 오는지만 본다(창 없이, CI·손 확인용, #190 4단계).
// 사용: node scripts/smoke-sidecar.mjs <node 실행 파일> <sidecar.mjs> <산출물 폴더(DROIDLENS_HOME 대신)>
// 개발 실행(DROIDLENS_PACKAGED=0)으로 띄워 사용자 Claude 설정(MCP 다시 등록)·앱 교체 정리를 건드리지 않는다
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const [node, script, home] = process.argv.slice(2);
if (!node || !script || !home) {
  console.error('사용: node scripts/smoke-sidecar.mjs <node> <sidecar.mjs> <산출물 폴더>');
  process.exit(2);
}
mkdirSync(home, { recursive: true });
const c = spawn(node, ['--disable-sigusr1', script], {
  env: { ...process.env, DROIDLENS_HOME: home, DROIDLENS_USERDATA: home, DROIDLENS_PACKAGED: '0', DROIDLENS_SHELL: 'tauri', DROIDLENS_VERSION: '0.0.0' },
  stdio: ['pipe', 'pipe', 'inherit'],
});
/** ready 뒤 끝나기를 기다리는 시간. 시험은 DROIDLENS_SMOKE_EXIT_MS 로 줄인다 */
const EXIT_MS = Number(process.env.DROIDLENS_SMOKE_EXIT_MS) || 10_000;
let buf = Buffer.alloc(0);
const fail = (why) => {
  console.error(`sidecar 확인 실패: ${why}`);
  c.kill();
  process.exit(1);
};
const timer = setTimeout(() => fail('30초 안에 ready 틀이 오지 않았습니다'), 30_000);
c.on('exit', (code) => fail(`ready 전에 끝났습니다(코드 ${code})`));
c.stdout.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  // 틀 = [종류 1][길이 4][본문]. 첫 틀이 ready 다
  if (buf.length < 5) return;
  const len = buf.readUInt32BE(1);
  if (buf.length < 5 + len) return;
  const m = JSON.parse(buf.subarray(5, 5 + len).toString('utf8'));
  if (m.t !== 'ready') fail(`첫 틀이 ready 가 아닙니다: ${m.t}`);
  clearTimeout(timer);
  c.removeAllListeners('exit');
  console.log(`sidecar ready (화면 호출 채널 ${m.channels.length}개, ${process.platform}-${process.arch}, node ${node})`);
  c.stdin.end(); // 껍데기가 죽은 것처럼 stdin 을 닫으면 sidecar 가 스스로 정리하고 끝난다
  // 끝나지 않으면 작업 시간 제한(45분)까지 멈춰 있지 않게 짧게 끊는다
  const exitTimer = setTimeout(() => fail(`ready 뒤 stdin 을 닫았는데 ${EXIT_MS / 1000}초 안에 끝나지 않았습니다`), EXIT_MS);
  c.on('exit', () => {
    clearTimeout(exitTimer);
    process.exit(0);
  });
});
