// 設定ページ: 守りの強さ、FF14 勢の手動登録、自分の語、端末のデータ（デザイン案 A・仕様 2.16）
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
  function btn(text, onClick, cls = 'btn') {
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
  // 戻せない操作は、同じ場所でもう一度だけ聞く。1 回目で言葉が変わり、「やめる」が出る（8 秒で元に戻る）
  function askTwice(button, sure, run) {
    const label = button.textContent;
    let since = 0;
    let timer = null;
    const back = () => {
      clearTimeout(timer);
      since = 0;
      button.textContent = label;
      no.remove();
    };
    const no = btn('やめる', () => {
      back();
      button.focus();
    });
    button.addEventListener('click', async () => {
      if (!since) {
        since = Date.now();
        button.textContent = sure;
        button.before(no);
        timer = setTimeout(back, 8000);
      } else if (Date.now() - since > 600) { // 続けて 2 回押してしまっただけなら、消さない
        back();
        await run();
      }
    });
  }

  // 語を伏せて出し、目のボタンで 1 語ずつ表示する（長さもわからないよう、伏せ字の数は同じ）
  const MASK = '●●●●●●';
  // 伏せた語（左）と、目のボタン（右のボタンの並びに入れる）を返す
  const EYE_PATHS = ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'];
  function maskedWord(text) {
    const label = span(MASK, 'grow mask');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn eye';
    b.setAttribute('aria-label', '語を表示する（ネタバレ注意）');
    b.setAttribute('aria-pressed', 'false');
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of EYE_PATHS) {
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    b.appendChild(svg);
    b.addEventListener('click', () => {
      const show = label.textContent === MASK;
      label.textContent = show ? text : MASK;
      label.className = show ? 'grow' : 'grow mask';
      b.setAttribute('aria-pressed', String(show));
      b.setAttribute('aria-label', show ? '語を伏せる' : '語を表示する（ネタバレ注意）');
    });
    return [label, b];
  }
  function empty(ul) {
    const e = li(span('まだありません'));
    e.classList.add('empty');
    ul.appendChild(e);
  }

  // ---- 強さ ----
  async function drawLevels() {
    const s = await SF.getSettings();
    const save = (patch) => SF.saveSettings(patch).then(drawLevels);
    SF.renderLevelPresets($('presets'), s.level, (v) => save({ level: v }));
    SF.renderLevelSegment($('levels'), s.level, (v) => save({ level: v }));

    $('closed').classList.toggle('hidden', s.state === 'on');
    $('reopen').classList.toggle('hidden', s.state === 'stopped');
    $('reopen').onclick = () => save({ level: SF.reopenLevel(s, s.config) });
    const at = SF.reopenTime(s, s.config);
    $('closed-text').textContent = {
      off: `いまは傘を閉じています。${at ? `${SF.timeText(at)} に、自動でひらきます。` : ''}`,
      cleared: 'クリアおめでとうございます。いまは何も隠していません。',
      stopped: s.stop ? SF.STOP_TEXT[s.stop.reason] + (s.stop.message ? ` ${s.stop.message}` : '') : '',
    }[s.state] || '';

    // 予約。ポップアップで「ふつう」を予約した人には「ふつう」、ほかの人には「がっちり」を出す
    // いまの強さ以下の予約（ゆるめの人が「ふつう」を予約したあと、自分で「ふつう」にした）は、もう意味がないので「がっちり」を出す
    const level = s.level || SF.reopenLevel(s, s.config);
    const target = s.startLevel > level ? s.startLevel : 5;
    const start = SF.startTime(s.config);
    $('book').classList.toggle('hidden', Date.now() >= start || level >= target);
    $('book-text').textContent = `${SF.dateText(start)} のアーリーアクセスから「${SF.levelName(target)}」に上げる`;
    $('book-on').checked = s.startLevel === target;
    // 「ずっと」閉じたまま予約を入れた人は、その日にひらいてほしい人。ひらかないと、入れた予約が何も起こさない
    $('book-on').onchange = (e) =>
      save(Object.assign({ startLevel: e.target.checked ? target : null }, e.target.checked && s.state === 'off' && !s.offUntil ? { offUntil: 'start' } : {}));
  }
  drawLevels();
  // 閉じた傘は時間がくるとひらくので、この画面に戻ってきたら描き直す
  document.addEventListener('visibilitychange', () => document.hidden || drawLevels());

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
  const lists = [drawAuthors()]; // 開いた直後に描く一覧。そろうまで待つのは、いちばん下

  // ---- 自分の語（伏せて出す。状態は配布中か確認待ちだけ） ----
  async function drawWords() {
    const { words } = await send({ type: 'listMyWords' });
    $('word-count').textContent = `${words.length} 語`;
    const ul = $('words');
    ul.textContent = '';
    if (!words.length) empty(ul);
    for (const w of words.sort((a, b) => b.t - a.t)) {
      const [word, eye] = maskedWord(w.label || w.value);
      ul.appendChild(
        li(
          word,
          // 種類の札は、以前の版で登録した「FF14の話題の語」のときだけ出す（いま登録できるのはネタバレ語だけ）
          ...(w.kind === 'related' ? [span('FF14の話題の語', 'badge no')] : []),
          span(w.published ? '配布中' : '確認待ち', 'badge ' + (w.published ? 'ok' : 'wait')),
          eye,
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
      const [word, eye] = maskedWord(w.v);
      ul.appendChild(
        li(
          word,
          eye,
          btn('戻す', async () => {
            await send({ type: 'unmarkKnown', value: w.v });
            drawKnown();
          })
        )
      );
    }
  }
  lists.push(drawKnown());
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
  lists.push(drawWords());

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
    row(t, '投稿を隠した / 画像を隠した / 表示', `${a.hide || 0} / ${a.blurMedia || 0} / ${a.show || 0}`);
    const avg = m.judged ? (m.totalMs / m.judged).toFixed(2) : '0';
    row(t, '処理時間（平均 / 最大）', `${avg} ms / ${(m.maxMs || 0).toFixed(2)} ms`);
    const r = m.reports || {};
    row(t, '報告: 見えた / 隠しすぎ / 語の間違い', `${r.leak || 0} / ${r.overhide || 0} / ${r.wrongWord || 0}`);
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
  askTwice($('reset-all'), '本当にすべて消す', async () => {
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
  async function drawLater() {
    const s = await SF.getSettings();
    const { items } = await send({ type: 'listReadLater' });
    const ul = $('later');
    ul.textContent = '';
    $('later-count').textContent = `${items.length} 件`;
    $('later-clear').classList.toggle('hidden', !items.length);
    if (!items.length) {
      $('later-note').textContent = '隠した投稿は、ここに控えておきます。ストーリーをクリアしたら、まとめて読めます。';
      return;
    }
    if (s.state !== 'cleared') {
      $('later-note').textContent = 'ストーリーをクリアしたら、傘を閉じたあとの画面で「ストーリーをクリアした」を選ぶと、ここから読めます（それまでは開けません）。';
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
      ul.appendChild(li(a, span(SF.TEXT.later[it.r] || '', 'tag'), when, btn('消す', async () => {
        await send({ type: 'removeReadLater', id: it.id });
        drawLater();
      })));
    }
  }
  askTwice($('later-clear'), '本当にすべて消す', async () => {
    await send({ type: 'removeReadLater' });
    drawLater();
  });
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.readLater || ch.settings) drawLater();
    if (ch.settings || ch.remoteConfig) drawLevels();
  });

  SF.renderPalettePicker($('palette'));

  // 左のメニュー: いま見ている項目に印を付ける（仕様 2.23）
  const links = [...document.querySelectorAll('.toc a')];
  const mark = (id) => links.forEach((a) => {
    const on = a.getAttribute('href') === `#${id}`;
    if (on === a.hasAttribute('aria-current')) return;
    if (!on) return a.removeAttribute('aria-current');
    a.setAttribute('aria-current', 'true');
    a.closest('.toc').scrollTo({ left: a.offsetLeft - 24 }); // 狭い画面では横に並ぶので、いまの項目が見えるところまで送る
  });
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

  const from = scrollY;
  Promise.all([...lists, drawFeatures(), drawLater(), drawData()]).then(() => {
    // 「まとめて読む」など、欄を指定して開いたとき: 上の一覧が伸びたぶんだけずれるので、出そろってから合わせ直す（自分で動かしていたら触らない）
    const to = location.hash && document.getElementById(location.hash.slice(1));
    if (to && Math.abs(scrollY - from) < 2) to.scrollIntoView({ behavior: 'instant' });
    performance.mark('sf-ready'); // 速さの試験で使う印（開いてから、全部の欄が出そろった時刻）
  });
})();
