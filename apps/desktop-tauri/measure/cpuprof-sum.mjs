// .cpuprofile 들에서 핫 경로별 자기 시간(self time) 합을 낸다. 사용: node cpuprof-sum.mjs <폴더>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.argv[2];
const buckets = [
  ['PNG 풀기·굽기(pngjs·zlib)', (n) => /pngjs|zlib|inflate|deflate/i.test(n.url + n.functionName)],
  ['JPEG 굽기(jpeg-js)', (n) => /jpeg-js/.test(n.url)],
  ['축소(rasterToJpeg)', (n) => /rasterToJpeg/.test(n.functionName)],
  ['스크린샷 비교(diffImages)', (n) => /diffImages|strokeRect/.test(n.functionName)],
  ['XML 파싱(fast-xml-parser)', (n) => /fast-xml-parser/.test(n.url)],
  ['뷰 계층 가공(hierarchy)', (n) => /hierarchy\.js/.test(n.url)],
  ['GC', (n) => n.functionName === '(garbage collector)'],
  ['대기(idle)', (n) => n.functionName === '(idle)'],
];
const out = {};
for (const f of readdirSync(dir).filter((x) => x.endsWith('.cpuprofile'))) {
  const p = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const self = new Map(); const dt = p.timeDeltas; 
  p.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (dt[i] ?? 0)));
  const total = dt.reduce((a, b) => a + b, 0) / 1000;
  const row = { totalMs: Math.round(total) };
  for (const node of p.nodes) {
    const ms = (self.get(node.id) ?? 0) / 1000; if (!ms) continue;
    const cf = node.callFrame; const b = buckets.find(([, t]) => t(cf));
    const k = b ? b[0] : '그 밖'; row[k] = (row[k] ?? 0) + ms;
  }
  for (const k of Object.keys(row)) row[k] = Math.round(row[k]);
  out[f] = row;
}
console.log(JSON.stringify(out, null, 1));
