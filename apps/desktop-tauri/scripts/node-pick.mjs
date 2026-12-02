// 묶을 node 고르기 (#190 4단계). prepare-resources.mjs 가 쓰고 test/release.test.mjs 가 시험한다.
// 출시 빌드(--target 을 준 묶기)는 scripts/fetch-node.mjs 가 SHA256 을 확인한 고정 버전만 쓴다.

/**
 * @param {{ release: boolean, envBin?: string, vendored: string, vendoredExists: boolean, vendoredVersion?: string, want: string, native: boolean, execPath: string }} o
 * @returns {string} 묶을 node 경로. 쓸 수 없으면 던진다
 */
export function chooseNode(o) {
  const fetch = `node scripts/fetch-node.mjs 로 받아 주세요`;
  if (o.release && o.envBin) throw new Error(`출시 빌드는 DROIDLENS_NODE_BIN 을 쓰지 않습니다(SHA256 고정을 거치지 않음). ${fetch}`);
  if (o.envBin) return o.envBin;
  if (o.vendoredExists) {
    if (o.vendoredVersion !== o.want) throw new Error(`받아 둔 node(${o.vendoredVersion ?? '버전 모름'})가 고정 버전(${o.want})과 다릅니다. ${fetch}`);
    return o.vendored;
  }
  if (o.release) throw new Error(`고정 버전 node 가 없습니다: ${o.vendored}. ${fetch}`);
  // 개발 묶기: 지금 기기용이면 지금 node 를 받는다
  if (o.native) return o.execPath;
  throw new Error(`다른 칩·OS 용 node 가 없습니다: ${o.vendored}. ${fetch}`);
}

/** 출시 빌드는 묶은 Node 의 라이선스가 있어야 한다. 문제가 있으면 그 글 */
export function licenseProblem(o) {
  return o.release && !o.exists ? '출시 빌드에 Node 라이선스가 없습니다. node scripts/fetch-node.mjs 로 받아 주세요' : undefined;
}
