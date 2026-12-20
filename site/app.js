// 外部登録サイトのトップ（仕様 2.4 の 2・2.16・2.17・2.22）。語の登録は register.html。
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const brand = window.SF_BRAND || {};
  document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = brand.name));
  document.querySelectorAll('[data-brand-en]').forEach((e) => (e.textContent = brand.nameEn || ''));
  document.querySelectorAll('[data-store]').forEach((e) => (e.href = cfg.STORE_URL));
  document.title = `ネタバレの雨は、傘の外で。 | ${brand.name}`;
  const $ = (id) => document.getElementById(id);

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function kindTag(kind) {
    return el('span', 'tag' + (kind === 'related' ? ' related' : ''), kind === 'related' ? 'FF14の話題の語' : 'ネタバレの語');
  }
  function stateLabel(published, text) {
    return el('span', 'state' + (published ? '' : ' wait'), text || (published ? '全員に配布中' : '確認待ち'));
  }

  // ---- スマホのメニュー ----
  $('menu-btn').addEventListener('click', () => {
    const open = $('nav').classList.toggle('open');
    $('menu-btn').setAttribute('aria-expanded', String(open));
  });
  $('nav').addEventListener('click', (e) => {
    if (e.target.closest('a')) {
      $('nav').classList.remove('open');
      $('menu-btn').setAttribute('aria-expanded', 'false');
    }
  });

  // ---- 拡張機能とつながっているか（上の帯）。登録は register.html で行う（仕様 2.22） ----
  function show(id, on) {
    $(id).classList.toggle('hidden', !on);
  }

  async function init() {
    const r = await window.SF_EXT.detect();
    if (r.state !== 'connected') return; // つながっていない: 「拡張機能を入れる」のまま
    const pong = r.pong;
    show('connected', true);
    $('band-level').textContent = pong.stopped ? '停止中' : `守りの強さ: ${pong.level ? `レベル ${pong.level}` : 'オフ（傘をとじています）'}`;
    document.querySelectorAll('.install-only').forEach((e) => e.classList.add('hidden'));
    document.querySelectorAll('.connected-only').forEach((e) => e.classList.remove('hidden'));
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
    return e.dev && !e.reporters ? '運営' : String(e.reporters);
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
    const max = Math.max(1, ...list.map((e) => e.reporters));
    const tbody = $('rows');
    const cards = $('cards');
    tbody.textContent = '';
    cards.textContent = '';
    for (const e of list.slice(0, shown)) {
      // PC: 表（報告数は水色の棒）
      const tr = el('tr');
      const word = el('td');
      word.appendChild(masked());
      const kind = el('td');
      kind.appendChild(kindTag(e.kind));
      const count = el('td');
      const c = el('span', 'count');
      const bar = el('span', 'bar');
      const fill = el('span');
      fill.style.width = `${Math.round((e.reporters / max) * 100)}%`;
      bar.appendChild(fill);
      c.append(el('b', null, countText(e)), bar);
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
      const label = $('pending-label');
      label.textContent = '確認待ち';
      const ns = addThresholds.spoiler || addThreshold;
      document.querySelectorAll('[data-threshold]').forEach((x) => (x.textContent = String(ns)));
      const nr = addThresholds.related || addThreshold;
      label.appendChild(el('span', 'long', ns === nr ? `（${ns} 人目の登録で配布）` : `（ネタバレの語 ${ns} 人・FF14の話題の語 ${nr} 人で配布）`));
      drawRows();
    } catch (e) {
      message('一覧を読み込めませんでした。しばらくしてから再読み込みしてください。');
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
