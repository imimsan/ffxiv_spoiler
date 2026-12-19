// 計測用（拡張機能の隔離された世界で、content.js より先に読み込む）。拡張機能の処理時間と回数を数える（test/perf/run.js が差し込む）
(() => {
  const P = (globalThis.__SFPERF = {
    busyMs: 0, // 拡張機能の処理にかかった時間の合計
    maxBatchMs: 0, // 1 回のまとまりの最大
    over8: 0, // 8ms を超えたまとまり
    calls: 0,
    observerCalls: 0,
    layoutReadsInObserver: 0,
    layoutReads: 0,
    hiddenCalls: 0, // タブが隠れているあいだに動いた回数
    hiddenBusyMs: 0,
    extract: 0,
    judgeWork: 0, // キャッシュを使わずに判定した回数
    judgeCalls: 0,
    hist: {},
  });
  let depth = 0;
  let inObserver = false;
  function timed(kind, fn) {
    return function (...a) {
      if (depth > 0) return fn.apply(this, a);
      depth++;
      const t = performance.now();
      try {
        return fn.apply(this, a);
      } finally {
        depth--;
        const d = performance.now() - t;
        P.busyMs += d;
        P.calls++;
        P.hist[kind] = (P.hist[kind] || 0) + 1;
        P.histMs = P.histMs || {};
        P.histMs[kind] = (P.histMs[kind] || 0) + d;
        if (d > 8) { P.slow = P.slow || {}; P.slow[kind] = (P.slow[kind] || 0) + 1; P.slowList = P.slowList || []; P.slowList.push([kind, Math.round(d), Math.round(t), P.lastNote || '']); if (P.slowList.length > 60) P.slowList.shift(); }
        if (d > P.maxBatchMs) P.maxBatchMs = d;
        if (d > 8) P.over8++;
        if (document.hidden) {
          P.hiddenCalls++;
          P.hiddenBusyMs += d;
        }
      }
    };
  }
  const MO = globalThis.MutationObserver;
  globalThis.MutationObserver = class extends MO {
    constructor(cb) {
      const w = timed('observer', cb);
      super(function (r, o) {
        P.observerCalls++;
        inObserver = true;
        try {
          return w.call(this, r, o);
        } finally {
          inObserver = false;
        }
      });
    }
  };
  for (const name of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask']) {
    const orig = globalThis[name];
    if (!orig) continue;
    globalThis[name] = function (fn, ...rest) {
      return orig.call(globalThis, typeof fn === 'function' ? timed(name, fn) : fn, ...rest);
    };
  }
  const IO = globalThis.IntersectionObserver;
  if (IO) globalThis.IntersectionObserver = class extends IO { constructor(cb, opt) { super(timed('intersection', cb), opt); } };
  const ael = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opt) {
    return ael.call(this, type, typeof fn === 'function' ? timed('event:' + type, fn) : fn, opt);
  };
  const onC = chrome.storage.onChanged.addListener.bind(chrome.storage.onChanged);
  chrome.storage.onChanged.addListener = (fn) => onC(timed('storage', fn));
  const onM = chrome.runtime.onMessage.addListener.bind(chrome.runtime.onMessage);
  chrome.runtime.onMessage.addListener = (fn) => onM(timed('message', fn));
  // 見た目の計算を強制する読み取り
  const gcs = globalThis.getComputedStyle;
  globalThis.getComputedStyle = function (...a) {
    P.layoutReads++;
    if (inObserver) P.layoutReadsInObserver++;
    return gcs.apply(this, a);
  };
  for (const [proto, prop] of [[Element.prototype, 'getBoundingClientRect'], [Element.prototype, 'getClientRects']]) {
    const o = proto[prop];
    proto[prop] = function (...a) {
      P.layoutReads++;
      if (inObserver) P.layoutReadsInObserver++;
      return o.apply(this, a);
    };
  }
  for (const prop of ['offsetHeight', 'offsetWidth', 'offsetTop', 'clientHeight', 'clientWidth', 'scrollHeight']) {
    const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop) || Object.getOwnPropertyDescriptor(Element.prototype, prop);
    if (!d || !d.get) continue;
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get() {
        P.layoutReads++;
        if (inObserver) P.layoutReadsInObserver++;
        return d.get.call(this);
      },
    });
  }
  // 結果を読む（ページから CustomEvent で頼まれたら html の属性に書く）
  document.addEventListener('sf-perf-reset', () => { P.maxBatchMs = 0; });
  document.addEventListener('sf-perf-read', () => {
    document.documentElement.setAttribute('data-sf-perf', JSON.stringify(P));
  });
  // 初回の読み込みの時間も数える
  P.startAt = performance.now();
})();
