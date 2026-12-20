// 登録サイトのトップ 2 場面目（仕様 2.19）: スクロールに合わせて、X 風の架空タイムラインのネタバレ投稿だけがたたまれる。
// 動きを減らす設定では、たたみ終えた姿を最初から見せる。
(() => {
  'use strict';
  const section = document.getElementById('how');
  const list = document.getElementById('tl');
  const view = list.parentElement;
  const tl = list.closest('.ntl');
  const steps = [...section.querySelectorAll('.nsteps li')];
  const reduceMq = matchMedia('(prefers-reduced-motion: reduce)');

  // 人も語もすべて架空
  const POSTS = [
    { n: 'サンプル太郎', id: '@example_taro', c: '#ffd27a', t: '今日のお昼はカレーにした。うまい。' },
    { n: 'もぐ', id: '@example_mog', c: '#ffb3c4', t: 'クリアした！<mark>ヴァルドの正体</mark>がまさかあの人だったなんて…', why: 'ネタバレとして登録された語が入っています', at: 0.10 },
    { n: 'けい', id: '@example_kei', c: '#b9f0c9', t: '週末は天気がいいらしい。どこか出かけたいな。' },
    { n: 'ひかり', id: '@example_hikari', c: '#a9d4ff', t: '<mark>白銀の塔</mark>のラストで泣いた。<mark>ミルシェ</mark>、ありがとう。', why: 'FF14の話題の語が入っています', at: 0.34 },
    { n: 'シェフ', id: '@example_chef', c: '#ffd9a8', t: '新しい包丁を買った。トマトが気持ちよく切れる。' },
    { n: 'ねこまる', id: '@example_neko', c: '#d9c7ff', t: '<mark>エンディング</mark>のあとの一枚、スクショ撮った。', why: 'FF14をプレイしている人の投稿です', at: 0.56 },
    { n: 'あおい', id: '@example_aoi', c: '#c7ecff', t: '駅前のパン屋、今日から新作が出てる。' },
    { n: 'サンプル太郎', id: '@example_taro', c: '#ffd27a', t: 'キーボードを替えた。打ち心地がいい。' },
  ];
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="#a9d4ff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4a9 9 0 0 1 9 8.5c-1-.9-2-.9-3 0-1-.9-2-.9-3 0-1-.9-2-.9-3 0-1-.9-2-.9-3 0-1-.9-2-.9-3 0-1-.9-2-.9-3 0A9 9 0 0 1 12 4z"/><path d="M12 12.5V19a2 2 0 0 0 4 0"/></svg>';

  list.innerHTML = POSTS.map((p) => `
    <div class="np-post">
      <div class="np-body">
        <div class="np-av" style="background:${p.c}">${p.n[0]}</div>
        <div><div class="np-who"><b>${p.n}</b>${p.id}</div><div class="np-txt">${p.t}</div></div>
      </div>
      <div class="np-shade"></div>
      ${p.why ? `<div class="np-sweep"></div><div class="np-folded">${ICON}<span><span class="np-long">ネタバレかもしれないので</span>たたみました</span><span class="np-why">理由: ${p.why}</span><span class="np-see">表示する</span></div>` : ''}
    </div>`).join('');
  const els = [...list.children];
  let full = [];
  const FOLDED = 60;

  function measure() {
    els.forEach((el) => el.style.removeProperty('--h'));
    full = els.map((el) => el.getBoundingClientRect().height);
    els.forEach((el, i) => el.style.setProperty('--h', `${full[i]}px`));
  }

  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  let lastP = -1;

  function set(p) {
    if (Math.abs(p - lastP) < 0.0005) return;
    lastP = p;
    POSTS.forEach((post, i) => {
      if (post.why == null) return;
      const f = ease(clamp01((p - post.at) / 0.16));
      const s = clamp01((p - post.at + 0.08) / 0.08);
      const el = els[i];
      el.style.setProperty('--f', f.toFixed(4));
      el.style.setProperty('--s', s.toFixed(4));
      el.style.setProperty('--h', `${full[i] - (full[i] - FOLDED) * f}px`);
    });
    const content = list.scrollHeight;
    const shift = Math.max(0, content - view.clientHeight) * ease(clamp01((p - 0.05) / 0.85));
    list.style.transform = `translateY(${-shift}px)`;
    tl.style.setProperty('--rx', `${14 - p * 8}deg`);
    tl.style.setProperty('--ry', `${-16 + p * 14}deg`);
    const on = p < 0.3 ? 0 : p < 0.62 ? 1 : 2;
    steps.forEach((li, i) => li.classList.toggle('on', i === on));
  }

  function progress() {
    const r = section.getBoundingClientRect();
    const total = r.height - innerHeight;
    return total > 0 ? clamp01(-r.top / total) : 1;
  }

  let ticking = false;
  function onScroll() {
    if (reduceMq.matches || ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; set(progress()); });
  }

  // 上の帯の高さ（場面の高さと、貼りつく位置に使う）と、夜の場面にいるあいだ上の帯を夜の色にする
  const top = document.querySelector('.top');
  function topHeight() { if (top) document.documentElement.style.setProperty('--toph', `${top.offsetHeight}px`); }
  function nightBar() {
    const edge = section.getBoundingClientRect().bottom - (top ? top.offsetHeight : 0) - innerHeight * 0.1;
    document.documentElement.classList.toggle('night', edge > 0);
  }
  addEventListener('scroll', nightBar, { passive: true });
  if (window.ResizeObserver && top) new ResizeObserver(topHeight).observe(top);
  topHeight(); nightBar();

  function apply() {
    measure(); lastP = -1;
    if (reduceMq.matches) { set(1); list.style.transform = 'none'; steps.forEach((li) => li.classList.add('on')); }
    else set(progress());
  }

  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', apply);
  reduceMq.addEventListener('change', apply);
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(apply);
  window.__fold = { set, progress };
})();
