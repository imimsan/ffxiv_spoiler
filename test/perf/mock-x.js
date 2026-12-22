// 本物の X に似せたタイムライン（性能を測るための見本）。article は X と同じく横並びの flex。
function page({ theme = 'light', count = 300 } = {}) {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ホーム / X</title><style>
body{margin:0;font:15px/1.4 sans-serif}
body.light{background-color:rgb(255,255,255);color:#0f1419}
body.dim{background-color:rgb(21,32,43);color:#f7f9f9}
body.dark{background-color:rgb(0,0,0);color:#e7e9ea}
main{display:flex;justify-content:center}
[data-testid="primaryColumn"]{width:600px;border-left:1px solid #8884;border-right:1px solid #8884}
article{display:flex;flex-direction:row;padding:12px 16px;border-bottom:1px solid #8884;gap:12px}
.av{width:40px;height:40px;border-radius:50%;flex:none;background:#8ecae6}
.mn{flex:1 1 0;min-width:0;display:flex;flex-direction:column}
.un{display:flex;gap:4px}.sub{opacity:.6}
.ph{height:260px;border-radius:16px;margin-top:10px;background:linear-gradient(135deg,#3a6ea5,#c0d6df)}
[role=group]{display:flex;justify-content:space-between;max-width:420px;margin-top:10px;opacity:.6;font-size:13px}
nav{position:fixed;left:8px;top:8px}
</style></head><body class="${theme}"><nav role="navigation"><a href="/watashi" data-testid="AppTabBar_Profile_Link">プロフィール</a></nav><main role="main"><div data-testid="primaryColumn"><div role="tablist"><div role="tab" aria-selected="true">おすすめ</div><div role="tab" aria-selected="false">フォロー中</div></div><section><div aria-label="タイムライン: ホーム" id="tl"></div></section></div></main>
<script>
(() => {
  const N = ${count};
  const WORDS = ['ヴァルド', 'ゼノリス', 'アルヴィナ'];
  const tl = document.getElementById('tl');
  let next = 0;
  const seen = [];
  function text(i) {
    const k = i % 6;
    if (k === 0) return WORDS[i % 3] + 'のところで泣いた ' + i;
    if (k === 1 || k === 4) return '新ジョブ楽しい #FF14 #白銀のワンダラー ' + i;
    return '今日のお昼はオムライスにしました ' + i;
  }
  function cell(i) {
    const c = document.createElement('div');
    c.setAttribute('data-testid', 'cellInnerDiv');
    const h = 'user_' + (i % 40);
    c.innerHTML = '<article data-testid="tweet" tabindex="0"><div class="av"></div><div class="mn">' +
      '<div data-testid="User-Name" class="un"><a role="link" href="/' + h + '"><span>ユーザー' + (i % 40) + '</span></a>' +
      '<a href="/' + h + '" class="sub"><span>@' + h + '</span></a><span class="sub">·</span>' +
      '<a href="/' + h + '/status/' + (100000 + i) + '" class="sub"><time datetime="2027-02-20T10:00:00Z">' + (i % 59 + 1) + '分</time></a></div>' +
      '<div data-testid="tweetText" lang="ja"><span>' + text(i) + '</span></div>' +
      (i % 4 === 0 ? '<div data-testid="tweetPhoto" class="ph"><img alt="画像" src="data:,"></div>' : '') +
      '<div role="group"><span>💬 <span>' + (i % 7) + '</span></span><span>🔁 <span>' + (i % 13) + '</span></span><span>♡ <span>' + (i % 50) + '</span></span></div>' +
      '</div></article>';
    return c;
  }
  for (let k = 0; k < N; k++) { tl.appendChild(cell(next)); seen.push(next); next++; }
  const S = (window.__mock = { added: N, removed: 0, returning: 0, frames: 0, longFrames: 0, longTasks: 0, longTaskMs: 0, running: false });
  // フレームの数と、落ちたフレーム（33ms 以上あいた）を数える
  let last = performance.now();
  function frame(t) { if (S.running) { S.frames++; if (t - last > 33.4) S.longFrames++; } last = t; requestAnimationFrame(frame); }
  requestAnimationFrame(frame);
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (S.running) { S.longTasks++; S.longTaskMs += e.duration; } } }).observe({ type: 'longtask', buffered: false }); } catch (e) {}
  // 50ms を超えたフレームの中身（何に時間を使ったか）: 拡張機能の処理・ページの処理・見た目の計算と描画
  S.loaf = { n: 0, ms: 0, extScriptMs: 0, pageScriptMs: 0, renderMs: 0, styleLayoutMs: 0 };
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (!S.running) continue;
        const L = S.loaf;
        L.n++; L.ms += e.duration;
        let sc = 0;
        for (const x of e.scripts || []) {
          sc += x.duration;
          if (String(x.sourceURL || '').startsWith('chrome-extension://')) L.extScriptMs += x.duration; else L.pageScriptMs += x.duration;
        }
        if (e.renderStart) L.renderMs += e.startTime + e.duration - e.renderStart;
        if (e.styleAndLayoutStart) L.styleLayoutMs += e.startTime + e.duration - e.styleAndLayoutStart;
      }
    }).observe({ type: 'long-animation-frame', buffered: false });
  } catch (e) {}
  let timers = [];
  // スクロール: 下に新しい投稿を足し、上の投稿を外す（X と同じく DOM には一定数だけ残す）。
  // 6 件に 1 件は、少し前に流れていった投稿が戻ってくる（スクロールを少し戻したときのように）
  S.startScroll = () => {
    S.running = true;
    timers.push(setInterval(() => { window.scrollBy(0, 30); }, 16));
    timers.push(setInterval(() => {
      for (let k = 0; k < 6; k++) {
        let i;
        if (k === 5 && seen.length > N + 100) { i = seen[seen.length - N - 1 - Math.floor(Math.random() * 100)]; S.returning++; }
        else { i = next++; seen.push(i); }
        tl.appendChild(cell(i)); S.added++;
        tl.firstElementChild.remove(); S.removed++;
      }
    }, 150));
  };
  // X が自分で書き換えるもの: 経過時間・いいねの数（1 秒ごと）
  S.startLiving = () => {
    S.running = true;
    timers.push(setInterval(() => {
      const ts = tl.querySelectorAll('time');
      for (let k = 0; k < ts.length; k += 10) ts[k].firstChild.data = (Math.random() * 59 | 0) + 1 + '分';
      const g = tl.querySelectorAll('[role=group] span span');
      for (let k = 0; k < 20; k++) { const s = g[Math.random() * g.length | 0]; if (s) s.firstChild.data = String(Math.random() * 100 | 0); }
    }, 1000));
  };
  S.setTheme = (t) => { document.body.className = t; };
  S.stop = () => { timers.forEach(clearInterval); timers = []; S.running = false; };
  S.reset = () => { Object.assign(S, { frames: 0, longFrames: 0, longTasks: 0, longTaskMs: 0, loaf: { n: 0, ms: 0, extScriptMs: 0, pageScriptMs: 0, renderMs: 0, styleLayoutMs: 0 } }); };
})();
</script></body></html>`;
}
module.exports = { page };
