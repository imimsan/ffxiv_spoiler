// 外部登録サイトのトップ（仕様 2.4 の 2・2.16・2.17・2.22）。語の登録は register.html。
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const brand = window.SF_BRAND || {};
  document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = brand.name));
  document.querySelectorAll('[data-brand-en]').forEach((e) => (e.textContent = brand.nameEn || ''));
  document.title = `${brand.name} - FF14 8.0 のネタバレ防止（パソコンの X 用）`;
  const $ = (id) => document.getElementById(id);

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function kindTag(kind) {
    return el('span', 'tag' + (kind === 'related' ? ' related' : ''), kind === 'related' ? 'FF14の話題の語' : 'ネタバレ語');
  }
  function stateLabel(published, text) {
    return el('span', 'state' + (published ? '' : ' wait'), text || (published ? 'みんなに配布中' : '確認待ち'));
  }

  // ---- 拡張機能とつながっているか（上の帯）。登録は register.html で行う（仕様 2.22） ----
  function show(id, on) {
    $(id).classList.toggle('hidden', !on);
  }

  async function init() {
    const r = await window.SF_EXT.detect();
    if (r.state !== 'connected') return; // つながっていない: 「拡張機能を入れる」のまま
    const pong = r.pong;
    show('connected', true);
    // 強さの呼び方は拡張機能の画面とそろえる（番号では呼ばない）
    const NAMES = ['', 'ゆるめ', 'ゆるめ＋', 'ふつう', 'ふつう＋', 'がっちり'];
    $('band-level').textContent = pong.stopped ? '停止中' : pong.level ? `守りの強さは「${NAMES[pong.level]}」` : 'いまは傘を閉じています';
  }

  // ---- みんなが登録した語の一覧（語は返ってこない。件数と状態だけ） ----
  const MASK = '●●●●●●';
  const PAGE = 30;
  let entries = [];
  let addThreshold = 2;
  let addThresholds = {};
  let kindFilter = '';
  let shown = PAGE;

  function masked() {
    const m = el('span', 'mask', MASK);
    m.setAttribute('aria-label', '伏せた語');
    return m;
  }
  function stateOf(e) {
    return e.status === 'published'
      ? stateLabel(true)
      : stateLabel(false, `確認待ち（あと ${Math.max(1, (addThresholds[e.kind] || addThreshold) - e.reporters)} 人）`);
  }
  function countText(e) {
    return e.dev && !e.reporters ? '開発者' : String(e.reporters);
  }
  function message(text) {
    $('rows').textContent = '';
    const tr = el('tr');
    const td = el('td', 'sub', text);
    td.colSpan = 4;
    tr.appendChild(td);
    $('rows').appendChild(tr);
    $('cards').textContent = '';
    $('cards').appendChild(el('li', 'sub', text));
  }

  function drawRows() {
    let list = entries.filter((e) => !kindFilter || e.kind === kindFilter);
    list = list.slice().sort((a, b) => ($('sort').value === 'new' ? b.id - a.id : b.reporters - a.reporters || b.id - a.id));
    if (!list.length) {
      message('まだありません');
      $('more').classList.add('hidden');
      return;
    }
    const tbody = $('rows');
    const cards = $('cards');
    tbody.textContent = '';
    cards.textContent = '';
    for (const e of list.slice(0, shown)) {
      // PC: 表（報告は人数だけ。ガラスのデザインで棒はなくした）
      const tr = el('tr');
      const word = el('td');
      word.appendChild(masked());
      const kind = el('td');
      kind.appendChild(kindTag(e.kind));
      const count = el('td');
      const c = el('span', 'count');
      c.append(el('b', null, countText(e)));
      if (!(e.dev && !e.reporters)) c.append(' 人');
      count.appendChild(c);
      const st = el('td');
      st.appendChild(stateOf(e));
      tr.append(word, kind, count, st);
      tbody.appendChild(tr);

      // スマホ: 1 語 1 枚
      const li = el('li');
      const main = el('span', 'wc-main');
      const meta = el('span', 'wc-meta');
      meta.append(kindTag(e.kind), stateOf(e));
      main.append(masked(), meta);
      const n = el('span', 'wc-count');
      n.append(el('b', null, countText(e)), el('span', null, e.dev && !e.reporters ? '初期リスト' : '件の報告'));
      li.append(main, n);
      cards.appendChild(li);
    }
    $('more').classList.toggle('hidden', list.length <= shown);
  }

  // ---- みんなの傘: 1 語を 1 粒にして、傘の布に並べる（真ん中から外へ。語が増えるほど広がる） ----
  const NS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  }
  const PANELS = [
    'M85 14 A74 74 0 0 0 11 98 Q25.8 89 40.6 98 A44.4 74 0 0 1 85 14 Z',
    'M85 14 A44.4 74 0 0 0 40.6 98 Q55.4 89 70.2 98 A14.8 74 0 0 1 85 14 Z',
    'M85 14 A14.8 74 0 0 0 70.2 98 Q85 89 99.8 98 A14.8 74 0 0 0 85 14 Z',
    'M85 14 A14.8 74 0 0 1 99.8 98 Q114.6 89 129.4 98 A44.4 74 0 0 0 85 14 Z',
    'M85 14 A44.4 74 0 0 1 129.4 98 Q144.2 89 159 98 A74 74 0 0 0 85 14 Z',
  ];
  // 傘の布の中の置き場所。ふちの波にかからないよう、下は少しあける
  function places(rows) {
    const out = [];
    for (let i = 0; i < rows; i++) {
      const r = ((i + 0.75) / rows) * 0.93;
      const n = Math.max(1, Math.round(Math.PI * r * rows * 0.86));
      for (let k = 0; k < n; k++) {
        const a = Math.PI + (Math.PI * (k + 0.5)) / n;
        const y = 91 + Math.sin(a) * 74 * r;
        if (y <= 89.5) out.push([85 + Math.cos(a) * 72 * r, y]);
      }
    }
    return out;
  }
  function drawSky(on, wait) {
    const box = $('sky-art');
    box.textContent = '';
    box.setAttribute('aria-label', `みんなの傘。ネタバレ語 ${on} 語をみんなに配布中、${wait} 語が登録待ちです`);
    let rows = 5;
    let spots = places(rows);
    while (spots.length < (on + wait) * 1.12 && rows < 60) spots = places(++rows);
    const size = Math.min(2.7, 25 / rows);
    const svg = svgEl('svg', { viewBox: '0 0 170 150' });
    const cloth = svgEl('g', { class: 'sky-cloth' });
    for (const d of PANELS) cloth.appendChild(svgEl('path', { d }));
    const drops = svgEl('g', { class: 'sky-drops' });
    spots.forEach(([x, y], i) => {
      const cls = i < on ? 'on' : i < on + wait ? 'wait' : 'none';
      const c = svgEl('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: (cls === 'none' ? size * 0.42 : size).toFixed(2), class: cls });
      c.style.transitionDelay = `${Math.round((i / spots.length) * 1200)}ms`; // 数が増えても 1.2 秒で灯りきる
      drops.appendChild(c);
    });
    svg.append(cloth, svgEl('path', { class: 'sky-stick', d: 'M85 14V5M85 98V134a8 8 0 0 0 16 0' }), drops);
    box.appendChild(svg);
    // 見えたときに、真ん中から順に灯る
    new IntersectionObserver((es, ob) => {
      if (!es[0].isIntersecting) return;
      box.classList.add('lit');
      ob.disconnect();
    }, { threshold: 0.3 }).observe(box);
  }

  async function loadList() {
    try {
      const res = await fetch(`${cfg.API_BASE}/v1/entries`);
      const data = await res.json();
      if (!data.ok) throw new Error('bad');
      entries = data.entries || [];
      addThreshold = data.addThreshold || 2;
      addThresholds = data.addThresholds || {};
      const fmt = (n) => Number(n || 0).toLocaleString('ja-JP');
      $('n-spoiler').textContent = fmt(data.counts.spoiler);
      $('n-related').textContent = fmt(data.counts.related);
      $('n-pending').textContent = fmt(data.counts.pending);
      $('k-on').textContent = fmt(data.counts.spoiler);
      const ns = addThresholds.spoiler || addThreshold;
      document.querySelectorAll('[data-threshold]').forEach((x) => (x.textContent = String(ns)));
      $('pending-label').textContent = ns === 2 ? 'あと 1 人の登録で加わる' : `${ns} 人がそろうのを待っている`;
      if (!data.counts.spoiler) $('list-title').innerHTML = '傘は、<em>これから</em>。';
      drawSky(data.counts.spoiler || 0, data.counts.pending || 0);
      drawRows();
    } catch (e) {
      message('一覧を読み込めませんでした。しばらくしてから、このページを読み込み直してください。');
      $('list-title').innerHTML = 'みんなで広げる、<em>1 本の傘</em>。';
      document.querySelector('.sky-key').hidden = true;
      $('n-related').closest('p').hidden = true;
      drawSky(0, 0);
    }
  }

  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      kindFilter = t.dataset.kind;
      shown = PAGE;
      document.querySelectorAll('.tab').forEach((x) => {
        x.classList.toggle('pri', x === t);
        x.setAttribute('aria-selected', String(x === t));
      });
      drawRows();
    })
  );
  $('sort').addEventListener('change', () => {
    shown = PAGE;
    drawRows();
  });
  $('more').addEventListener('click', () => {
    shown += PAGE;
    drawRows();
  });

  init();
  loadList();
})();
