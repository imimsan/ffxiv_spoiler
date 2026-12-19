// 計測用（extract.js のあと、content.js の前）。判定の回数と時間を数える（test/perf/run.js が差し込む）
(() => {
  const P = globalThis.__SFPERF;
  const SF = globalThis.SF;
  P.extractMs = 0;
  P.judgeMs = 0;
  const ex = SF.extract;
  SF.extract = function (...a) { P.extract++; const t = performance.now(); try { return ex.apply(this, a); } finally { P.extractMs += performance.now() - t; } };
  const j = SF.judge;
  SF.judge = function (...a) {
    P.judgeCalls++;
    const t = performance.now();
    const r = j.apply(this, a);
    P.judgeMs += performance.now() - t;
    if (r && r.stage !== 'cache' && r.stage !== 'off') {
      P.judgeWork++;
      const id = a[0] && a[0].id;
      P.ids = P.ids || {};
      P.ids[id] = (P.ids[id] || 0) + 1;
    }
    return r;
  };
})();
