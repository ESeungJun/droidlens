// 메인 창 초기화 스크립트(main.rs 의 INIT, #190). Electron preload 와 같은 window.dl 을 만든다.
// - invoke: 끝에 붙은 undefined 인자는 잘라 낸다(JSON 으로 가면 null 이 되어 처리기의 기본값이 안 먹는다)
// - on: 'dl-ev' 는 처음부터 듣고, 아직 듣는 쪽이 없는 채널의 이벤트는 조금 모아 두었다가 처음 붙는 쪽에 넘긴다
(() => {
  const T = window.__TAURI__;
  const listeners = new Map();
  const early = new Map();
  const EARLY_MAX = 100;
  let earlyCount = 0;
  const deliver = (ev, payload) => {
    const set = listeners.get(ev);
    if (set && set.size) {
      for (const fn of [...set]) fn(payload);
      return;
    }
    if (earlyCount >= EARLY_MAX) return;
    earlyCount++;
    if (!early.has(ev)) early.set(ev, []);
    early.get(ev).push(payload);
  };
  T.event.listen('dl-ev', (e) => {
    const { ev, payload } = e.payload || {};
    deliver(ev, payload);
  });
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
        const queued = early.get(channel);
        if (queued) {
          early.delete(channel);
          earlyCount -= queued.length;
          queueMicrotask(() => {
            for (const p of queued) fn(p);
          });
        }
        return () => listeners.get(channel)?.delete(fn);
      },
    }),
  });
})();
