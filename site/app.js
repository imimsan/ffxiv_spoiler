// 外部登録サイト（仕様 2.4 の 2）。語は拡張機能に渡し、拡張機能が匿名 ID をつけてサーバーに送る。
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const brand = window.SF_BRAND || {};
  document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = brand.name));
  document.title = `ネタバレ語の登録 | ${brand.name}`;
  const $ = (id) => document.getElementById(id);
  const ERRORS = {
    too_short: '3 文字以上にしてください',
    too_long: '長すぎます',
    rate_limited: '今日の送信上限のため、この端末だけに登録しました',
    offline: 'サーバーにはあとで送ります',
  };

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
    $('store-link').href = cfg.STORE_URL;
    const pong = await call({ type: 'ping' });
    if (!pong || !pong.ok) {
      show('need-extension', true);
      return;
    }
    show('confirm', true);
  }

  $('cleared').addEventListener('change', (e) => {
    $('go').disabled = !e.target.checked;
  });
  $('go').addEventListener('click', () => {
    show('confirm', false);
    show('form', true);
    loadMine();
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
      const li = document.createElement('li');
      li.className = 'ng';
      li.textContent = '拡張機能に渡せませんでした。ページを再読み込みしてください。';
      ul.appendChild(li);
      return;
    }
    const failed = [];
    res.results.forEach((r, i) => {
      const li = document.createElement('li');
      const w = document.createElement('span');
      w.textContent = words[i];
      const s = document.createElement('span');
      if (r.ok) {
        s.className = 'ok';
        s.textContent =
          typeof r.reporters === 'number'
            ? `登録しました（報告 ${r.reporters} 件${r.published ? '・全員に配布中' : ''}）`
            : '登録しました' + (r.error ? `（${ERRORS[r.error] || r.error}）` : '');
      } else {
        s.className = 'ng';
        s.textContent = ERRORS[r.error] || '登録できませんでした';
        failed.push(words[i]);
      }
      li.append(w, s);
      ul.appendChild(li);
    });
    $('words').value = failed.join('\n');
    loadMine();
  });

  async function loadMine() {
    const res = await call({ type: 'listMyWords' });
    const ul = $('mine');
    ul.textContent = '';
    const list = (res && res.words) || [];
    if (!list.length) {
      const li = document.createElement('li');
      li.className = 'small';
      li.textContent = 'まだありません';
      ul.appendChild(li);
      return;
    }
    for (const w of list.sort((a, b) => b.t - a.t)) {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${w.label || w.value}（${w.kind === 'related' ? '関連語' : '確定語'}）`;
      const btn = document.createElement('button');
      btn.className = 'secondary';
      btn.type = 'button';
      btn.textContent = '取り消す';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await call({ type: 'removeMyWord', value: w.value, kind: w.kind });
        loadMine();
      });
      li.append(label, btn);
      ul.appendChild(li);
    }
  }

  // ---- みんなが登録した語の一覧（語は返ってこない。件数と状態だけ） ----
  const MASK = '●●●●●●';
  const PAGE = 100;
  let entries = [];
  let addThreshold = 2;
  let kindFilter = '';
  let shown = PAGE;

  function td(text, cls) {
    const e = document.createElement('td');
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function drawRows() {
    const tbody = $('rows');
    tbody.textContent = '';
    let list = entries.filter((e) => !kindFilter || e.kind === kindFilter);
    list = list.slice().sort((a, b) => ($('sort').value === 'new' ? b.id - a.id : b.reporters - a.reporters || b.id - a.id));
    if (!list.length) {
      const tr = document.createElement('tr');
      tr.appendChild(td('まだありません', 'small'));
      tr.firstChild.colSpan = 4;
      tbody.appendChild(tr);
    }
    for (const e of list.slice(0, shown)) {
      const tr = document.createElement('tr');
      const kind = td();
      const k = document.createElement('span');
      k.className = 'kind' + (e.kind === 'related' ? ' related' : '');
      k.textContent = e.kind === 'related' ? '関連語' : '確定語';
      kind.appendChild(k);
      const st = td();
      const s = document.createElement('span');
      if (e.status === 'published') {
        s.className = 'st-ok';
        s.textContent = '全員に配布中';
      } else {
        s.className = 'st-wait';
        s.textContent = `確認待ち（あと ${Math.max(1, addThreshold - e.reporters)} 人）`;
      }
      st.appendChild(s);
      tr.append(td(MASK, 'mask'), kind, td(e.dev && !e.reporters ? '運営' : String(e.reporters), 'num'), st);
      tbody.appendChild(tr);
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
      const fmt = (n) => Number(n || 0).toLocaleString('ja-JP');
      $('n-spoiler').textContent = fmt(data.counts.spoiler);
      $('n-related').textContent = fmt(data.counts.related);
      $('n-pending').textContent = fmt(data.counts.pending);
      $('pending-label').textContent = `確認待ち（${addThreshold} 人目の登録で配布）`;
      drawRows();
    } catch (e) {
      $('rows').textContent = '';
      const tr = document.createElement('tr');
      tr.appendChild(td('一覧を読み込めませんでした。しばらくしてから再読み込みしてください。', 'small'));
      tr.firstChild.colSpan = 4;
      $('rows').appendChild(tr);
    }
  }

  document.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      kindFilter = t.dataset.kind;
      shown = PAGE;
      document.querySelectorAll('.tab').forEach((x) => {
        x.classList.toggle('on', x === t);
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
  $('to-form').addEventListener('click', (e) => {
    e.preventDefault();
    const target = ['form', 'confirm', 'need-extension'].map($).find((x) => !x.classList.contains('hidden'));
    (target || document.body).scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  init();
  loadList();
})();
