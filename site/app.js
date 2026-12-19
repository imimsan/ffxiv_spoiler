// 外部登録サイト（仕様 2.4 の 2・2.16・2.17）。語は拡張機能に渡し、拡張機能が匿名 ID をつけてサーバーに送る。
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const brand = window.SF_BRAND || {};
  document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = brand.name));
  document.querySelectorAll('[data-brand-en]').forEach((e) => (e.textContent = brand.nameEn || ''));
  document.querySelectorAll('[data-store]').forEach((e) => (e.href = cfg.STORE_URL));
  document.title = `X のネタバレから、あなたを守る傘。 | ${brand.name}`;
  const $ = (id) => document.getElementById(id);
  const ERRORS = {
    too_short: '3 文字以上にしてください',
    too_long: '長すぎます',
    rate_limited: '今日の送信上限のため、この端末だけに登録しました',
    offline: 'サーバーにはあとで送ります',
  };
  const NS = 'http://www.w3.org/2000/svg';

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function umbrellaIcon() {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ic');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', '#umbrella');
    svg.appendChild(use);
    return svg;
  }
  function kindTag(kind) {
    return el('span', 'tag' + (kind === 'related' ? ' related' : ''), kind === 'related' ? '関連語' : '確定語');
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

  // ---- 拡張機能とのやりとり ----
  function call(msg) {
    return new Promise((resolve) => {
      if (!window.chrome || !chrome.runtime || !chrome.runtime.sendMessage) return resolve(null);
      try {
        chrome.runtime.sendMessage(cfg.EXTENSION_ID, msg, (res) => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(res || null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function show(id, on) {
    $(id).classList.toggle('hidden', !on);
  }

  async function init() {
    const pong = await call({ type: 'ping' });
    if (!pong || !pong.ok) return; // つながっていない: 「拡張機能を入れる」のまま
    // つながっているとき: 上に帯を出し、登録はクリアの確認から
    show('connected', true);
    $('band-level').textContent = pong.stopped ? '停止中' : `守りの強さ: ${pong.level ? `レベル ${pong.level}` : 'オフ（傘をとじています）'}`;
    document.querySelectorAll('.install-only').forEach((e) => e.classList.add('hidden'));
    document.querySelectorAll('.connected-only').forEach((e) => e.classList.remove('hidden'));
    show('need-extension', false);
    show('confirm', true);
  }

  $('cleared').addEventListener('change', (e) => {
    $('go').disabled = !e.target.checked;
  });
  $('go').addEventListener('click', () => {
    show('confirm', false);
    show('form', true);
    loadMine();
    $('words').focus();
  });

  $('submit').addEventListener('click', async () => {
    const words = $('words')
      .value.split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!words.length) return;
    const kind = document.querySelector('input[name="kind"]:checked').value;
    $('submit').disabled = true;
    const res = await call({ type: 'addWords', words, kind });
    $('submit').disabled = false;
    const ul = $('results');
    ul.textContent = '';
    if (!res || !res.ok) {
      ul.appendChild(el('li', 'ng', '拡張機能に渡せませんでした。ページを再読み込みしてください。'));
      return;
    }
    const failed = [];
    res.results.forEach((r, i) => {
      let text;
      if (r.ok) {
        text =
          typeof r.reporters === 'number'
            ? `「${words[i]}」を登録しました（報告 ${r.reporters} 件${r.published ? '・全員に配布中' : ''}）`
            : `「${words[i]}」を登録しました` + (r.error ? `（${ERRORS[r.error] || r.error}）` : '');
      } else {
        text = `「${words[i]}」: ${ERRORS[r.error] || '登録できませんでした'}`;
        failed.push(words[i]);
      }
      const li = el('li', r.ok ? '' : 'ng');
      if (r.ok) li.appendChild(umbrellaIcon());
      li.appendChild(el('span', null, text));
      ul.appendChild(li);
    });
    $('words').value = failed.join('\n');
    loadMine();
    loadList();
  });

  async function loadMine() {
    const res = await call({ type: 'listMyWords' });
    const ul = $('mine');
    ul.textContent = '';
    const list = (res && res.words) || [];
    if (!list.length) {
      ul.appendChild(el('li', 'empty', 'まだありません'));
      return;
    }
    for (const w of list.sort((a, b) => b.t - a.t)) {
      const li = el('li');
      const btn = el('button', 'btn mini', '取り消す');
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await call({ type: 'removeMyWord', value: w.value, kind: w.kind });
        loadMine();
      });
      li.append(el('b', null, w.label || w.value), kindTag(w.kind), stateLabel(!!w.published), btn);
      ul.appendChild(li);
    }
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
      label.appendChild(el('span', 'long', ns === nr ? `（${ns} 人目の登録で配布）` : `（確定語 ${ns} 人・関連語 ${nr} 人で配布）`));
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
