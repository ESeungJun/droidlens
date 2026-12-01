// #172 4단계: core 핫 경로를 Flip3 실제 데이터로 잰다(중앙값 ms). 기기 왕복과 순수 계산을 나눠 본다
import { writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const here = fileURLToPath(new URL('.', import.meta.url));
process.env.ADB_PATH = join(here, '../bench/adb-flip3-only.sh');
const dl = await import(join(here, '../../packages/core/dist/index.js'));
const { PNG } = await import(join(here, '../../packages/core/node_modules/pngjs/lib/png.js'));
const N = Number(process.argv[2] ?? 15);
const dev = new dl.Adb().device(process.env.ONLY_SERIAL);
const med = (a) => { const s = [...a].sort((x, y) => x - y); return +s[Math.floor(s.length / 2)].toFixed(2); };
const time = async (fn) => { const t = performance.now(); const r = await fn(); return [performance.now() - t, r]; };
const r = {};
const add = (k, v) => (r[k] ??= []).push(v);
let png, prev, xml;
for (let i = 0; i < N; i++) {
  const [ts, p] = await time(() => dl.screenshot(dev)); add('기기 캡처 받기(screencap, 왕복)', ts); png = p;
  const [td] = await time(() => PNG.sync.read(png)); add('PNG 풀기(1080×2640)', td);
  const [tj] = await time(() => dl.downscaleToJpeg(png, 900, 70)); add('PNG→JPEG 축소(긴 변 900)', tj);
  if (prev) { const [tc] = await time(() => dl.diffImages(prev, png, { tolerance: 16 })); add('스크린샷 비교(diffImages)', tc); }
  prev = png;
  const [tx, x] = await time(() => dl.withAgent(dev, (a) => a.hierarchyXml())); add('뷰 계층 XML 받기(에이전트, 왕복)', tx); xml = typeof x === 'string' ? x : x.value;
  const [tp, h] = await time(() => dl.parseHierarchyXml(xml)); add('뷰 계층 XML 파싱', tp);
  const [tg] = await time(() => dl.structureSignature(h.root)); add('화면 서명(structureSignature)', tg);
  const [tt] = await time(() => dl.toCompactText(h.root)); add('요약 글(toCompactText)', tt);
}
writeFileSync(join(here, 'screen.png'), png); writeFileSync(join(here, 'hier.xml'), xml);
const out = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { median: med(v), n: v.length }]));
out.xmlBytes = Buffer.byteLength(xml); out.pngBytes = png.length;
writeFileSync(join(here, 'profile.json'), JSON.stringify(out, null, 1));
console.log(out);
process.exit(0);
