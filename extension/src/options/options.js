// 設定ページ: レベル、FF14 勢の手動登録、自分の語、端末のデータ（デザイン案 A・仕様 2.16）
(async function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  const send = (msg) => chrome.runtime.sendMessage(msg);
  document.title = `設定 | ${SF.CONFIG.APP_NAME}`;
  $('brand-name').textContent = SF.CONFIG.APP_NAME;
  $('privacy').href = new URL('privacy.html', SF.CONFIG.SITE_URL).toString();
  $('guide').href = new URL('guide.html', SF.CONFIG.SITE_URL).toString();

  function li(...children) {
    const e = document.createElement('li');
    e.append(...children);
    return e;
  }
  function span(text, cls) {
    const e = document.createElement('span');
    if (cls) e.className = cls;
    e.textContent = text;
    return e;
  }
  function btn(text, onClick, cls = 'btn mini') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }
  function msg(id, text, ok) {
    $(id).textContent = text;
    $(id).className = 'msg ' + (ok ? 'ok' : 'ng');
  }

  // 語を伏せて出し、目のボタンで 1 語ずつ表示する（長さもわからないよう、伏せ字の数は同じ）
  const MASK = '●●●●●●';
  const EYE = 'M12 5c4.5 0 8.3 2.9 10 7-1.7 4.1-5.5 7-10 7s-8.3-2.9-10-7c1.7-4.1 5.5-7 10-7zm0 2c-3.3 0-6.2 2-7.8 5 1.6 3 4.5 5 7.8 5s6.2-2 7.8-5c-1.6-3-4.5-5-7.8-5zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6z';
  function maskedWord(text) {
    const wrap = document.createElement('span');
    wrap.className = 'grow';
    const label = span(MASK, 'mask');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye';
    b.setAttribute('aria-label', '語を表示する（ネタバレ注意）');
    b.setAttribute('aria-pressed', 'false');
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', EYE);
    svg.appendChild(path);
    b.appendChild(svg);
    b.addEventListener('click', () => {
      const show = label.textContent === MASK;
      label.textContent = show ? text : MASK;
      label.className = show ? '' : 'mask';
      b.setAttribute('aria-pressed', String(show));
      b.setAttribute('aria-label', show ? '語を伏せる' : '語を表示する（ネタバレ注意）');
    });
    const row = document.createElement('span');
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.gap = '6px';
    row.append(b, label);
    wrap.appendChild(row);
    return wrap;
  }
  function empty(ul) {
    const e = li(span('まだありません'));
    e.classList.add('empty');
    ul.appendChild(e);
  }

  // ---- レベル ----
  async function drawLevels(level) {
    const choose = async (v) => drawLevels((await SF.saveSettings({ level: v })).level);
    SF.renderLevelPresets($('presets'), level, choose);
    SF.renderLevelSegment($('levels'), level, choose);
  }
  drawLevels((await SF.getSettings()).level);

  // ---- FF14 勢（登録した人）と、FF14 勢から外す人。保存は同じ manualAuthors（true / false） ----
  async function drawAuthors() {
    const { authors } = await send({ type: 'listManualAuthors' });
    const entries = Object.entries(authors).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [listId, countId, yes] of [['authors', 'author-count', true], ['excludes', 'exclude-count', false]]) {
      const ul = $(listId);
      ul.textContent = '';
      const mine = entries.filter(([, v]) => v === yes);
      $(countId).textContent = `${mine.length} 人`;
      if (!mine.length) empty(ul);
      for (const [handle] of mine) {
        const a = document.createElement('a');
        a.href = `https://x.com/${handle}`;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = '@' + handle;
        const grow = document.createElement('span');
        grow.className = 'grow';
        grow.appendChild(a);
        ul.appendChild(
          li(
            grow,
            btn(yes ? '登録を取り消す' : '外すのをやめる', async () => {
              await send({ type: 'setAuthor', handle, isFF14: null });
              drawAuthors();
            })
          )
        );
      }
    }
  }
  // 同じ人をもう一方の欄に入れたら、そちらへ移る（1 人は「登録」か「外す」のどちらか）
  for (const [formId, inputId, msgId, yes] of [['author-form', 'author-handle', 'author-msg', true], ['exclude-form', 'exclude-handle', 'exclude-msg', false]]) {
    $(formId).addEventListener('submit', async (e) => {
      e.preventDefault();
      const handle = $(inputId).value.trim().replace(/^@/, '');
      const r = await send({ type: 'setAuthor', handle, isFF14: yes });
      if (!r || !r.ok) return msg(msgId, 'アカウント ID は英数字と _ の 15 文字以内で入力してください', false);
      $(inputId).value = '';
      msg(msgId, yes ? `@${handle.toLowerCase()} を FF14 勢に登録しました` : `@${handle.toLowerCase()} を FF14 勢から外しました`, true);
      drawAuthors();
    });
  }
  drawAuthors();

  // ---- 自分の語（伏せて出す。状態は配布中か確認待ちだけ） ----
  async function drawWords() {
    const { words } = await send({ type: 'listMyWords' });
    $('word-count').textContent = `${words.length} 語`;
    const ul = $('words');
    ul.textContent = '';
    if (!words.length) empty(ul);
    for (const w of words.sort((a, b) => b.t - a.t)) {
      ul.appendChild(
        li(
          maskedWord(w.label || w.value),
          span(w.kind === 'related' ? 'FF14の話題の語' : 'ネタバレの語', 'badge' + (w.kind === 'related' ? ' no' : '')),
          span(w.published ? '配布中' : '確認待ち', 'badge ' + (w.published ? 'ok' : 'wait')),
          btn('取り消す', async () => {
            await send({ type: 'removeMyWord', value: w.value, kind: w.kind });
            drawWords();
          })
        )
      );
    }
  }
  async function drawKnown() {
    const { words } = await send({ type: 'listKnown' });
    $('known-count').textContent = `${words.length} 語`;
    const ul = $('known');
    ul.textContent = '';
    if (!words.length) empty(ul);
    for (const w of words.sort((a, b) => b.t - a.t)) {
      ul.appendChild(
        li(
          maskedWord(w.v),
          btn('戻す', async () => {
            await send({ type: 'unmarkKnown', value: w.v });
            drawKnown();
          })
        )
      );
    }
  }
  drawKnown();
  $('word-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = $('word-input').value.trim();
    if (!value) return;
    const r = await send({ type: 'addWord', value, kind: 'spoiler' });
    if (!r || !r.ok) {
      const text = { too_short: '3 文字以上にしてください', too_long: '長すぎます' }[r && r.error] || '登録できませんでした';
      return msg('word-msg', text, false);
    }
    $('word-input').value = '';
    msg('word-msg', '登録しました', true);
    drawWords();
  });
  drawWords();

  // ---- 端末のデータ ----
  function row(table, label, value) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.textContent = label;
    const td = document.createElement('td');
    td.textContent = value;
    tr.append(th, td);
    table.appendChild(tr);
  }

  // 段階ごとに「そこで決まった数」と「次へ回った数」（仕様 2.12）
  function drawMetrics(m) {
    const t = $('metrics');
    t.textContent = '';
    const stages = m.stages || {};
    let remain = m.judged || 0;
    row(t, '判定した投稿', `${remain} 件`);
    for (const [key, label] of [
      ['cache', '1. キャッシュ'],
      ['keyword', '2. キーワード'],
      ['author', '3. 投稿者'],
    ]) {
      const decided = stages[key] || 0;
      remain -= decided;
      row(t, label, `決定 ${decided} / 次へ ${Math.max(remain, 0)}`);
    }
    const a = m.actions || {};
    row(t, '隠した / ぼかした / 表示', `${a.hide || 0} / ${a.blurMedia || 0} / ${a.show || 0}`);
    const avg = m.judged ? (m.totalMs / m.judged).toFixed(2) : '0';
    row(t, '処理時間（平均 / 最大）', `${avg} ms / ${(m.maxMs || 0).toFixed(2)} ms`);
    const r = m.reports || {};
    row(t, '報告: 見えた / 隠しすぎ / 間違った語', `${r.leak || 0} / ${r.overhide || 0} / ${r.wrongWord || 0}`);
  }

  async function drawData() {
    const st = await send({ type: 'getStatus' });
    $('n-hidden').textContent = st.manualHidden;
    $('n-ignored').textContent = st.ignored;
    $('send-metrics').checked = !!(st.settings && st.settings.sendMetrics);
    drawMetrics(st.metrics);
  }
  $('send-metrics').addEventListener('change', (e) => SF.saveSettings({ sendMetrics: e.target.checked }));
  $('reset-metrics').addEventListener('click', async () => {
    await send({ type: 'resetMetrics' });
    drawData();
  });
  $('clear-hidden').addEventListener('click', async () => {
    await send({ type: 'clearManualHidden' });
    drawData();
  });
  $('clear-ignored').addEventListener('click', async () => {
    await send({ type: 'clearIgnored' });
    drawData();
  });
  $('reset-all').addEventListener('click', async () => {
    if (!confirm('この端末に保存した登録・計測・隠した投稿をすべて消します。よろしいですか？')) return;
    await send({ type: 'resetAll' });
    drawAuthors();
    drawWords();
    drawKnown();
    drawData();
  });
  // ---- 便利機能（仕様 2.21） ----
  async function drawFeatures() {
    const s = await SF.getSettings();
    const f = Object.assign({ following: true, compose: true, readLater: true, recommend: true }, s.features || {});
    document.querySelectorAll('[data-feature]').forEach((c) => (c.checked = f[c.dataset.feature] !== false));
  }
  document.querySelectorAll('[data-feature]').forEach((c) =>
    c.addEventListener('change', async () => {
      const s = await SF.getSettings();
      const f = Object.assign({}, s.features || {}, { [c.dataset.feature]: c.checked });
      await SF.saveSettings({ features: f });
    })
  );

  // ---- クリアしたら読む。クリアするまでは件数だけ出し、投稿は開けないようにする ----
  // 理由は、隠した投稿のカバーと同じ言い方にそろえる（短く。2026-12-20）
  const REASON = { spoiler: 'ネタバレとして登録された語', related: 'FF14の話題の語', author: 'FF14をプレイしている人の投稿', quote: '引用元', care: 'ネタバレ注意のタグ' };
  async function drawLater() {
    const s = await SF.getSettings();
    const { items } = await send({ type: 'listReadLater' });
    const ul = $('later');
    ul.textContent = '';
    $('later-count').textContent = `${items.length} 件`;
    $('later-clear').classList.toggle('hidden', !items.length);
    const cleared = s.level === 0;
    if (!items.length) {
      $('later-note').textContent = '隠した投稿は、ここに控えておきます。ストーリーをクリアしたら、まとめて読めます。';
      return;
    }
    if (!cleared) {
      $('later-note').textContent = 'ストーリーをクリアして「オフ」にすると、ここから読めます（それまでは開けません）。';
      return;
    }
    $('later-note').textContent = 'クリアおめでとうございます。押すと X でその投稿を開きます。';
    for (const it of items) {
      const a = document.createElement('a');
      a.href = `https://x.com/${encodeURIComponent(it.h)}/status/${encodeURIComponent(it.id)}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'grow';
      a.textContent = `@${it.h} の投稿`;
      const when = span(new Date(it.t).toLocaleDateString('ja-JP'), 'sub');
      ul.appendChild(li(a, span(REASON[it.r] || '', 'tag'), when, btn('消す', async () => {
        await send({ type: 'removeReadLater', id: it.id });
        drawLater();
      })));
    }
  }
  $('later-clear').addEventListener('click', async () => {
    if (!confirm('「クリアしたら読む」に控えた投稿をすべて消します。よろしいですか？')) return;
    await send({ type: 'removeReadLater' });
    drawLater();
  });
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.readLater || ch.settings) drawLater();
  });

  SF.renderPalettePicker($('palette'));

  // 左のメニュー: いま見ている項目に印を付ける（仕様 2.23）
  const links = [...document.querySelectorAll('.toc a')];
  const mark = (id) => links.forEach((a) => (a.getAttribute('href') === `#${id}` ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  const seen = new Map();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) seen.set(e.target.id, e.isIntersecting);
      const first = links.map((a) => a.getAttribute('href').slice(1)).find((id) => seen.get(id));
      if (first) mark(first);
    },
    { rootMargin: '-10% 0px -55% 0px' }
  );
  document.querySelectorAll('main .card[id]').forEach((c) => io.observe(c));
  mark((location.hash || '#sec-level').slice(1));

  // 速さの試験で使う印（開いてから、全部の欄が出そろった時刻）
  Promise.all([drawFeatures(), drawLater(), drawData()]).then(() => performance.mark('sf-ready'));
})();
