// #172 앱 시작 시간·메모리 재기. node measure-app.mjs <실행 파일> <이름> <start|mem> [반복=5] [기다림초=300]
import { fileURLToPath } from 'node:url';
// - 시작 시간: 띄운 순간부터 System Events 가 그 프로세스의 창을 처음 보는 순간까지(50ms 간격)
// - 메모리: 앱 프로세스 트리 + 띄운 뒤 새로 생긴 WebKit XPC 프로세스(WKWebView 는 launchd 아래에 뜬다)의 footprint 합과 RSS 합
// 창은 HP E273q(x=1728,y=82)로 옮긴다. 데이터는 .work/bench/home-<이름> 에만 쓴다
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const [bin, label, mode, repArg, waitArg] = process.argv.slice(2);
const reps = Number(repArg ?? 5), waitS = Number(waitArg ?? 300);
const here = fileURLToPath(new URL('.', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = () => execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,comm='], { encoding: 'utf8' }).trim().split('\n').map((l) => {
  const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
  return { pid: +m[1], ppid: +m[2], rss: +m[3], comm: m[4] };
});
const osa = (s) => { try { return execFileSync('osascript', ['-e', s], { encoding: 'utf8', timeout: 3000 }).trim(); } catch { return ''; } };
// 창이 화면에 보이는지: CGWindowList(화면에 있는 일반 창)로 본다. System Events 는 가끔 늦게 잡았다
const winId = (pid) => { try { return execFileSync(join(here, 'winid'), [String(pid), '--all'], { encoding: 'utf8' }).trim(); } catch { return '0'; } };
const winCount = (pid) => { try { return Number(execFileSync(join(here, 'winid'), [String(pid), '--all'], { encoding: 'utf8' }).trim()) > 0 ? 1 : 0; } catch { return 0; } };
const moveWin = (pid) => osa(`tell application "System Events" to tell (first process whose unix id is ${pid}) to set position of window 1 to {1828, 132}`);
let webKeep = null; // 시작 뒤 10초 안에 생긴 WebKit 만 이 앱 것으로 본다(나중에 생긴 건 다른 앱)
const isElectron = () => /Electron|DroidLens\.app/.test(bin);
function tree(rootPid, before) {
  const all = procs();
  const kids = new Set([rootPid]);
  let grew = true;
  while (grew) { grew = false; for (const p of all) if (!kids.has(p.pid) && kids.has(p.ppid)) { kids.add(p.pid); grew = true; } }
  let web = isElectron() ? [] : all.filter((p) => !before.has(p.pid) && /com\.apple\.WebKit\./.test(p.comm));
  if (webKeep) web = web.filter((p) => webKeep.has(p.pid)); else webKeep = new Set(web.map((p) => p.pid));
  return [...all.filter((p) => kids.has(p.pid)), ...web];
}
function footprint(pids) {
  const f = join(here, `fp-${label}.json`);
  try { execFileSync('footprint', ['-j', f, ...pids.flatMap((p) => ['-p', String(p)])], { stdio: 'ignore', timeout: 60000 }); } catch {}
  if (!existsSync(f)) return undefined;
  const j = JSON.parse(readFileSync(f, 'utf8'));
  return j.total_footprint ?? j['total footprint'] ?? undefined;
}
async function launch(i) {
  const home = join(here, `home-${label}`); mkdirSync(home, { recursive: true });
  const before = new Set(procs().map((p) => p.pid));
  const args = /Electron|DroidLens\.app/.test(bin) ? [`--user-data-dir=${join(home, 'ud')}`] : [];
  const t0 = performance.now();
  const ch = spawn(bin, args, { env: { ...process.env, DROIDLENS_HOME: home, ADB_PATH: join(here, 'adb-flip3-only.sh') }, stdio: 'ignore', detached: true });
  let tw, tc;
  for (let k = 0; k < 600; k++) { if (winCount(ch.pid) > 0) { tw = performance.now() - t0; break; } await sleep(50); }
  moveWin(ch.pid);
  // 화면이 그려질 때까지: 창 캡처 PNG 가 빈 배경(작은 파일)에서 화면(큰 파일)으로 바뀌는 시점. 캡처 한 번에 약 0.1초라 그만큼 오차
  const cap = join(here, `paint-${label}.png`);
  for (let k = 0; tw && k < 300; k++) {
    const id = winId(ch.pid);
    try { execFileSync('screencapture', ['-x', '-o', `-l${id}`, cap], { stdio: 'ignore' }); } catch {}
    if (existsSync(cap) && statSync(cap).size > 60000) { tc = performance.now() - t0; break; }
  }
  return { ch, before, tw, tc };
}
const out = { label, bin, mode, runs: [] };
if (mode === 'start') {
  for (let i = 0; i < reps; i++) {
    const { ch, tw, tc } = await launch(i);
    out.runs.push({ windowMs: tw && Math.round(tw), paintMs: tc && Math.round(tc) });
    console.log(label, 'start', i, tw && Math.round(tw), tc && Math.round(tc));
    await sleep(3000);
    try { process.kill(-ch.pid, 'SIGTERM'); } catch { try { ch.kill(); } catch {} }
    await sleep(3000);
  }
  const v = out.runs.map((r) => r.windowMs).filter(Boolean).sort((a, b) => a - b);
  out.medianWindowMs = v[Math.floor(v.length / 2)];
  const c = out.runs.map((r) => r.paintMs).filter(Boolean).sort((a, b) => a - b);
  out.medianPaintMs = c[Math.floor(c.length / 2)];
} else {
  const { ch, before, tw } = await launch(0);
  out.windowMs = tw && Math.round(tw);
  const snap = (tag) => {
    const ps = tree(ch.pid, before);
    const s = { tag, procs: ps.map((p) => `${p.pid} ${p.comm.split('/').pop()} ${Math.round(p.rss / 1024)}MB`), rssMB: Math.round(ps.reduce((a, p) => a + p.rss, 0) / 1024), footprintMB: undefined };
    const fp = footprint(ps.map((p) => p.pid));
    if (fp) s.footprintMB = Math.round(fp / 1048576);
    out[tag] = s; console.log(label, tag, s.rssMB, s.footprintMB, ps.length);
  };
  await sleep(10000); snap('after10s');
  await sleep(waitS * 1000 - 10000); snap(`after${waitS}s`);
  try { process.kill(-ch.pid, 'SIGTERM'); } catch { try { ch.kill(); } catch {} }
  await sleep(3000);
}
writeFileSync(join(here, `${label}-${mode}.json`), JSON.stringify(out, null, 1));
