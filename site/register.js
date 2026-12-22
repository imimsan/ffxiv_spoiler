// 語の登録ページ（仕様 2.22）。語は拡張機能に渡し、拡張機能が匿名 ID をつけてサーバーに送る。
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const brand = window.SF_BRAND || {};
  const EXT = window.SF_EXT;
  const $ = (id) => document.getElementById(id);
  document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = brand.name));
  document.querySelectorAll('[data-brand-en]').forEach((e) => (e.textContent = brand.nameEn || ''));
  document.querySelectorAll('[data-store]').forEach((e) => (e.href = cfg.STORE_URL));
  document.querySelectorAll('.store-ready').forEach((e) => e.classList.toggle('hidden', !EXT.storeReady));
  document.querySelectorAll('.store-wait').forEach((e) => e.classList.toggle('hidden', EXT.storeReady));
  document.title = `ネタバレ語を登録する | ${brand.name}`;

  const MIN = 3;
  const MAX = 60;
  const LIMIT = 100;
  const CLEARED_KEY = 'sf-cleared';
  const ERRORS = {
    too_short: '3 文字以上にしてください',
    too_long: '長すぎます',
    rate_limited: '今日の送信上限に達したので、みんなへの登録は明日、自動で送ります',
    offline: 'サーバーにはあとで送ります',
  };

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function umbrellaIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ic');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', '#umbrella');
    svg.appendChild(use);
    return svg;
  }
  // 比べるためのそろえ方（拡張機能の正規化の簡易版。最終的な判定は拡張機能が行う）
  const key = (s) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
      .replace(/\s+/g, '');

  // ---- スマホのメニュー ----
  $('menu-btn').addEventListener('click', () => {
    const open = $('nav').classList.toggle('open');
    $('menu-btn').setAttribute('aria-expanded', String(open));
  });

  // ---- 画面の切り替え ----
  const STATES = ['checking', 'unsupported', 'missing', 'blocked', 'confirm', 'form'];
  function view(name) {
    for (const s of STATES) $(`st-${s}`).classList.toggle('hidden', s !== name);
    const step = name === 'form' ? 3 : name === 'confirm' ? 2 : 1;
    document.querySelectorAll('#steps li').forEach((li) => {
      const n = Number(li.dataset.step);
      li.classList.toggle('done', n < step);
      li.classList.toggle('now', n === step);
      if (n === step) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
  }

  document.querySelectorAll('[data-reload]').forEach((b) => b.addEventListener('click', () => location.reload()));
  document.querySelectorAll('[data-copy-url]').forEach((b) =>
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(location.origin + location.pathname);
        document.querySelectorAll('[data-copied]').forEach((p) => (p.hidden = false));
      } catch (e) {}
    })
  );

  // ---- クリアの確認 ----
  function remembered() {
    try {
      return localStorage.getItem(CLEARED_KEY) === '1';
    } catch (e) {
      return false;
    }
  }
  $('cleared').addEventListener('change', (e) => ($('go').disabled = !e.target.checked));
  $('go').addEventListener('click', () => {
    if ($('remember').checked) {
      try {
        localStorage.setItem(CLEARED_KEY, '1');
      } catch (e) {}
    }
    openForm();
  });
  function openForm() {
    view('form');
    loadMine();
    $('words').focus();
  }

  // ---- 1 行ずつの下見 ----
  let mine = [];
  let valid = [];
  let sending = false; // 登録を送っている間は、もう一度送らせない
  function lines() {
    return $('words')
      .value.split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  function preview() {
    const ul = $('preview');
    ul.textContent = '';
    const kind = 'spoiler';
    const have = new Set(mine.filter((w) => w.kind === kind).map((w) => key(w.label || w.value)));
    const seen = new Set();
    valid = [];
    for (const w of lines()) {
      const len = [...w].length;
      const k = key(w);
      let ng = '';
      if (len < MIN) ng = '3 文字以上に';
      else if (len > MAX) ng = '長すぎます';
      else if (seen.has(k)) ng = '同じ語が上にあります';
      else if (have.has(k)) ng = '登録済み';
      else if (valid.length >= LIMIT) ng = '一度に 100 語まで';
      seen.add(k);
      if (!ng) valid.push(w);
      const li = el('li', ng ? 'ng' : 'ok');
      li.append(el('span', 'pv-word', w), el('span', 'pv-note', ng || 'OK'));
      ul.appendChild(li);
    }
    if (sending) return;
    $('submit').disabled = !valid.length;
    $('submit').textContent = valid.length ? `${valid.length} 語を登録する` : '登録する';
  }
  $('words').addEventListener('input', preview);
  $('words').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!$('submit').disabled) $('submit').click();
    }
  });

  // ---- 登録 ----
  $('submit').addEventListener('click', async () => {
    const words = valid.slice();
    if (!words.length || sending) return;
    sending = true;
    const kind = 'spoiler';
    $('submit').disabled = true;
    $('submit').textContent = '送っています…';
    const res = await EXT.call({ type: 'addWords', words, kind });
    const ul = $('results');
    ul.textContent = '';
    if (!res || !res.ok) {
      ul.appendChild(el('li', 'ng', '拡張機能に渡せませんでした。ページを再読み込みしてください。'));
      sending = false;
      preview();
      return;
    }
    const failed = [];
    res.results.forEach((r, i) => {
      let text;
      if (r.ok) {
        text =
          typeof r.reporters === 'number'
            ? `「${words[i]}」を登録しました（報告 ${r.reporters} 件${r.published ? '・全員に配布中' : ''}）`
            : `「${words[i]}」を登録しました` +
              (r.common ? '（ふだんの投稿にもよく出る言葉なので、このパソコンだけで使います）' : r.error ? `（${ERRORS[r.error] || ERRORS.offline}）` : '');
      } else {
        text = `「${words[i]}」: ${ERRORS[r.error] || '登録できませんでした'}`;
        failed.push(words[i]);
      }
      const li = el('li', r.ok ? '' : 'ng');
      if (r.ok) li.appendChild(umbrellaIcon());
      li.appendChild(el('span', null, text));
      ul.appendChild(li);
    });
    // 登録できた語は入力欄から消す。できなかった語と、下見ではじいた行は残す
    const sent = new Set(words.filter((w) => !failed.includes(w)));
    $('words').value = lines()
      .filter((w) => !sent.has(w))
      .join('\n');
    sending = false;
    await loadMine();
  });

  // ---- 自分が登録した語 ----
  async function loadMine() {
    const res = await EXT.call({ type: 'listMyWords' });
    mine = (res && res.words) || [];
    const ul = $('mine');
    ul.textContent = '';
    $('mine-count').textContent = String(mine.length);
    if (!mine.length) ul.appendChild(el('li', 'empty', 'まだありません'));
    for (const w of mine.slice().sort((a, b) => b.t - a.t)) {
      const li = el('li');
      const btn = el('button', 'btn mini', '取り消す');
      btn.type = 'button';
      btn.setAttribute('aria-label', `「${w.label || w.value}」を取り消す`);
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await EXT.call({ type: 'removeMyWord', value: w.value, kind: w.kind });
        loadMine();
      });
      const state = el('span', 'state' + (w.published ? '' : ' wait'), w.local ? 'このパソコンだけ' : w.published ? '全員に配布中' : '確認待ち');
      const tag = el('span', 'tag' + (w.kind === 'related' ? ' related' : ''), w.kind === 'related' ? 'FF14の話題の語' : 'ネタバレ語');
      li.append(el('b', null, w.label || w.value), tag, state, btn);
      ul.appendChild(li);
    }
    preview();
  }

  // ---- 何人で配られるか（サーバーの設定） ----
  fetch(`${cfg.API_BASE}/v1/entries`)
    .then((r) => r.json())
    .then((d) => {
      const n = (d.addThresholds && d.addThresholds.spoiler) || d.addThreshold;
      if (n) document.querySelectorAll('[data-threshold]').forEach((x) => (x.textContent = String(n)));
    })
    .catch(() => {});

  // ---- はじめに、拡張機能とつながるか調べる ----
  view('checking');
  EXT.detect().then((r) => {
    if (r.state !== 'connected') return view(r.state);
    // つながっているなら、上の帯の「拡張機能を入れる」は出さない（トップと同じ）
    document.querySelectorAll('.install-only').forEach((e) => e.classList.add('hidden'));
    if (remembered()) openForm();
    else view('confirm');
  });
})();
