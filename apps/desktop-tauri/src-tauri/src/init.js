// 메인 창 초기화 스크립트(main.rs 의 INIT, #190). Electron preload 와 같은 window.dl 을 만든다.
// - invoke: 끝에 붙은 undefined 인자는 잘라 낸다(JSON 으로 가면 null 이 되어 처리기의 기본값이 안 먹는다)
// - on: 'dl-ev'(글자 이벤트)와 바이너리 이벤트 Channel(미러 조각)을 처음부터 듣는다.
//   아직 듣는 쪽이 없는 글자 이벤트는 10초·100개까지 모았다가 처음 붙는 쪽에 순서대로 넘긴다.
//   바이트 이벤트는 모아 두지 않는다(듣는 쪽이 없을 때 온 미러 조각은 쓸 데가 없고 메모리만 붙잡는다)
(() => {
  const T = window.__TAURI__;
  const listeners = new Map();
  /** 채널 → [{at, payload}]. 붙는 쪽이 생기면 다 넘길 때까지 새 이벤트도 여기 뒤에 줄 세운다 */
  const early = new Map();
  const EARLY_MAX = 100;
  const EARLY_TTL_MS = 10_000;
  let earlyCount = 0;
  const utf8 = new TextDecoder();

  const fresh = (q) => q.filter((e) => Date.now() - e.at <= EARLY_TTL_MS);
  /** 모든 채널에서 묵은 것을 덜어 내고 개수를 다시 센다(한 채널의 묵은 것이 전체 칸을 막지 않게) */
  const prune = () => {
    earlyCount = 0;
    for (const [ev, q] of early) {
      const kept = fresh(q);
      if (kept.length) early.set(ev, kept);
      else early.delete(ev);
      earlyCount += kept.length;
    }
  };
  /** keep=false 면 듣는 쪽이 없을 때 모아 두지 않고 버린다(바이트 이벤트) */
  const deliver = (ev, payload, keep = true) => {
    const set = listeners.get(ev);
    // 붙은 쪽이 있어도 모아 둔 것을 아직 넘기는 중이면 그 뒤에 줄 세워 순서를 지킨다
    if (set && set.size && !early.has(ev)) {
      for (const fn of [...set]) fn(payload);
      return;
    }
    if (!set || !set.size) {
      if (!keep) return;
      prune();
      if (earlyCount >= EARLY_MAX) return;
    }
    earlyCount++;
    if (!early.has(ev)) early.set(ev, []);
    early.get(ev).push({ at: Date.now(), payload });
  };

  /** Channel 메시지 = sidecar 바이너리 틀 본문 그대로: [메타 JSON 길이 4바이트][메타 JSON {t, ev, payload}][바이트] → payload.data 에 Uint8Array 를 넣어 넘긴다 */
  const onBin = (buf) => {
    try {
      if (!(buf instanceof ArrayBuffer) || buf.byteLength < 4) return;
      const ml = new DataView(buf).getUint32(0);
      if (4 + ml > buf.byteLength) return;
      const meta = JSON.parse(utf8.decode(new Uint8Array(buf, 4, ml)));
      if (!meta || typeof meta.ev !== 'string') return;
      deliver(meta.ev, { ...(meta.payload || {}), data: new Uint8Array(buf, 4 + ml) }, false);
    } catch {
      /* 형식이 틀린 메시지는 버린다 */
    }
  };

  T.event.listen('dl-ev', (e) => {
    const { ev, payload } = e.payload || {};
    deliver(ev, payload);
  });
  // 미러 조각 같은 바이트 이벤트는 JSON 이벤트로 보내면 배열 글자로 바뀌어 커지므로 Channel 하나로 raw 로 받는다
  const bin = new T.core.Channel();
  bin.onmessage = onBin;
  // 껍데기가 이미 sidecar 를 포기한 뒤에 페이지가 떴으면 그 알림(sidecar:failed)을 놓쳤으므로 여기서 다시 넘긴다
  T.core
    .invoke('dl_events', { channel: bin })
    .then((state) => {
      if (state === 'failed') deliver('sidecar:failed', null);
    })
    .catch(() => undefined);

  Object.defineProperty(window, 'dl', {
    value: Object.freeze({
      // 바이트 응답(ArrayBuffer)은 Electron 과 같게 { ok: true, data: Uint8Array } 로 바꾼다
      invoke: (channel, ...args) => {
        while (args.length && args[args.length - 1] === undefined) args.pop();
        return T.core
          .invoke('dl_invoke', { channel, args })
          .then((r) => (r instanceof ArrayBuffer ? { ok: true, data: new Uint8Array(r) } : r))
          .catch((e) => ({ ok: false, error: String(e) }));
      },
      on: (channel, fn) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel).add(fn);
        if (early.has(channel)) {
          // 다음 마이크로태스크에 모아 둔 것(그사이 온 것 포함)을 순서대로 넘긴다
          queueMicrotask(() => {
            const q = early.get(channel);
            const set = listeners.get(channel);
            // 그사이 떨어졌으면 지우지 않고 다음에 붙는 쪽을 위해 그대로 둔다
            if (!q || !set || !set.size) return;
            early.delete(channel);
            earlyCount -= q.length;
            for (const e of fresh(q)) for (const f of [...set]) f(e.payload);
          });
        }
        return () => listeners.get(channel)?.delete(fn);
      },
    }),
  });
})();
