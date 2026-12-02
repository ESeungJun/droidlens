// 화면(렌더러) 쪽 작은 순수 함수 시험 (#190). apps/desktop 에는 시험 도구가 없어 같은 node --test 로 돈다
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
let D;
before(async () => {
  await build({
    entryPoints: { decoder: here + '../../desktop/src/renderer/src/decoder.ts' },
    bundle: true, platform: 'node', format: 'esm', outdir: here + '../dist-test', logLevel: 'silent',
  });
  D = await import(here + '../dist-test/decoder.js');
});

/** VideoDecoder 처럼 닫힌 뒤 close() 를 다시 부르면 InvalidStateError 를 던지는 가짜 */
function fakeDecoder(state = 'configured') {
  const d = {
    state,
    closes: 0,
    close() {
      if (d.state === 'closed') throw new Error('InvalidStateError: Cannot call close on a closed codec');
      d.state = 'closed';
      d.closes++;
    },
  };
  return d;
}

test('closeDecoder 는 열린 디코더만 닫고, 이미 닫힌 것·없는 것은 그냥 지나간다', () => {
  const d = fakeDecoder();
  D.closeDecoder(d);
  D.closeDecoder(d);
  assert.equal(d.closes, 1);
  // 디코더 오류로 브라우저가 먼저 닫은 경우(state = closed)
  D.closeDecoder(fakeDecoder('closed'));
  D.closeDecoder(null);
});

test('close 가 다른 이유로 던져도 정리 코드가 멈추지 않는다', () => {
  D.closeDecoder({ state: 'configured', close() { throw new Error('boom'); } });
});
