// 화면 비교용 같은 데이터: 가짜 앱 QA 계획 1개 + 회차 1개(통과 1·실패 1) + 시나리오 캡처 1장
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const home = join(here, 'home-seed'); rmSync(home, { recursive: true, force: true }); mkdirSync(home, { recursive: true });
process.env.DROIDLENS_HOME = home;
const qa = await import(join(here, '../../packages/core/dist/qa/index.js'));
const { PNG } = await import(join(here, '../../packages/core/node_modules/pngjs/lib/png.js'));
const plan = await qa.createQaPlan({ name: '로그인·찜 시험 계획', app: 'com.example.shop' });
await qa.saveQaPlan({ ...plan, requirements: [{ id: 'R-01', text: '로그인' }, { id: 'R-02', text: '찜하기' }], cases: [
  { id: 'TC-001', title: '정상 로그인', requirements: ['R-01'], priority: 'P0', kind: 'normal', steps: ['이메일 입력', '로그인 누르기'], expected: ['홈이 보인다'], selected: true },
  { id: 'TC-002', title: '상품 상세에서 찜하기', requirements: ['R-02'], priority: 'P1', kind: 'normal', steps: ['상품 누르기', '하트 누르기'], expected: ['하트가 채워진다'], selected: true },
] });
const run = await qa.createQaRun(plan.id);
const sid = '20261201-120000_TC-001'; const sdir = join(home, 'scenarios', sid); mkdirSync(sdir, { recursive: true });
const png = new PNG({ width: 270, height: 600 }); for (let i = 0; i < png.data.length; i += 4) { const y = Math.floor(i / 4 / 270); png.data[i] = 30 + y / 6; png.data[i + 1] = 120; png.data[i + 2] = 90 + y / 8; png.data[i + 3] = 255; }
writeFileSync(join(sdir, 'step-001.png'), PNG.sync.write(png));
writeFileSync(join(sdir, 'scenario.json'), JSON.stringify({ id: sid, name: 'TC-001', goal: '정상 로그인', tc: { plan: plan.id, case: 'TC-001', run: run.id }, startedAt: Date.now() - 60000, finishedAt: Date.now(), verdict: 'pass', steps: [{ index: 1, at: Date.now(), title: '홈 확인', status: 'pass', screenshot: 'step-001.png', check: { by: 'assert', expect: '홈', actual: '홈' } }] }));
await qa.recordQaResult(plan.id, run.id, { case: 'TC-001', status: 'pass', mode: 'agent', report: join(sdir, 'report.html') });
await qa.recordQaResult(plan.id, run.id, { case: 'TC-002', status: 'fail', mode: 'agent', detail: '하트가 채워지지 않음' });
console.log('seed', home, plan.id, run.id);
