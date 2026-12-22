// 登録サイトのトップ 2 場面目（仕様 2.19）: スクロールに合わせて、X 風の架空タイムラインのネタバレ投稿だけがたたまれる。
// ガラスのデザイン（2026-12-21）: 見本はガラスのカードの中に平らに置く。たたんだあとは、アイコンと名前の行を残して
// 本文だけを「理由とボタン」のカバーに替える（X の上の実際の表示と同じ形）。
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
    { n: 'サンプル太郎', id: '@example_taro', c: '#c9a26b', t: '今日のお昼はカレーにした。うまい。' },
    { n: 'もぐ', id: '@example_mog', c: '#8c7fd1', t: 'クリアした！<mark>ヴァルドの正体</mark>がまさかあの人だったなんて…', why: 'ネタバレ語が入っています', at: 0.10 },
    { n: 'けい', id: '@example_kei', c: '#6f8fa8', t: '週末は天気がいいらしい。どこか出かけたいな。' },
    { n: 'ひかり', id: '@example_hikari', c: '#7fb8a4', t: '<mark>白銀の塔</mark>のラストで泣いた。<mark>ミルシェ</mark>、ありがとう。', why: 'FF14の話題の語が入っています', at: 0.34 },
    { n: 'シェフ', id: '@example_chef', c: '#d19a7f', t: '新しい包丁を買った。トマトが気持ちよく切れる。' },
    { n: 'ねこまる', id: '@example_neko', c: '#b58fc9', t: '<mark>エンディング</mark>のあとの一枚、スクショ撮った。', why: 'FF14をプレイしている人の投稿です', at: 0.56 },
    { n: 'あおい', id: '@example_aoi', c: '#7fa6d1', t: '駅前のパン屋、今日から新作が出てる。' },
    { n: 'サンプル太郎', id: '@example_taro', c: '#c9a26b', t: 'キーボードを替えた。打ち心地がいい。' },
  ];
  const ICON = '<svg viewBox="0 0 24 24"><path d="M2.5 12.5a9.5 9.5 0 0 1 19 0q-2.4-1.9-4.75 0-2.4-1.9-4.75 0-2.4-1.9-4.75 0-2.4-1.9-4.75 0z" fill="currentColor"/><path d="M12 12.5V19a2 2 0 0 0 4 0M12 1.8V3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  list.innerHTML = POSTS.map((p) => `
    <div class="np-post${p.why ? ' np-spoil' : ''}">
      <span class="np-av" style="background:${p.c}"></span>
      <div class="np-main">
        <div class="np-who"><b>${p.n}</b>${p.id}</div>
        <div class="np-swap">
          <div class="np-txt">${p.t}</div>
          ${p.why ? `<div class="np-cover"><span class="np-ic">${ICON}</span><span class="np-why"><b>ネタバレの可能性があります</b>${p.why}</span><span class="np-btns"><span>5 秒だけ見る</span><span>表示する</span></span></div>` : ''}
        </div>
      </div>
    </div>`).join('');
  const els = [...list.children];
  // たたむ投稿ごとに、本文の高さとカバーの高さを覚えておく（その間を行き来させる）
  let sizes = [];

  function measure() {
    sizes = els.map((el) => {
      const swap = el.querySelector('.np-swap');
      const cover = el.querySelector('.np-cover');
      if (!cover) return null;
      swap.style.removeProperty('height');
      return { swap, text: el.querySelector('.np-txt').offsetHeight, cover: cover.offsetHeight };
    });
  }

  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  let lastP = -1;

  function set(p) {
    if (Math.abs(p - lastP) < 0.0005) return;
    lastP = p;
    POSTS.forEach((post, i) => {
      if (post.why == null || !sizes[i]) return;
      const f = ease(clamp01((p - post.at) / 0.16));
      const s = sizes[i];
      els[i].style.setProperty('--f', f.toFixed(4));
      s.swap.style.height = `${(s.text + (s.cover - s.text) * f).toFixed(1)}px`;
    });
    const content = list.scrollHeight;
    const shift = Math.max(0, content - view.clientHeight) * ease(clamp01((p - 0.05) / 0.85));
    list.style.transform = `translateY(${-shift}px)`;
    const on = p < 0.3 ? 0 : p < 0.62 ? 1 : 2;
    steps.forEach((li, i) => li.classList.toggle('on', i === on));
  }

  // 見本が画面の下から上へ通り抜けるあいだに 0 → 1（下の 85% の高さに来たら始まり、上の 15% で終わる）
  function progress() {
    const r = tl.getBoundingClientRect();
    return clamp01((innerHeight * 0.85 - r.top) / (innerHeight * 0.7));
  }

  let ticking = false;
  function onScroll() {
    if (reduceMq.matches || ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; set(progress()); });
  }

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
