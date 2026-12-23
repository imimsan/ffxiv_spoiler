// 設定ページ: 守りの強さ、FF14 勢の手動登録、隠さない人、自分の語、このパソコンのデータ（仕様 2.16）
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
  // more: 文のうしろに出すボタン。一覧が伸びて画面の外へ下がっていたら、見えるところまで送る
  function msg(id, text, ok, ...more) {
    $(id).replaceChildren(text, ...more);
    $(id).className = 'msg ' + (ok ? 'ok' : 'ng');
    $(id).scrollIntoView({ block: 'nearest' });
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

  // 一覧を入れ替える。行のボタンを押して消えたときは、同じ場所に来た行の同じボタンへフォーカスを移す（なくなったら、その欄の入力か見出しへ）
  function refill(ul, rows) {
    const buttons = (row) => (row ? [...row.querySelectorAll('a, button')].reverse() : []); // 行によって左のボタンの数がちがうので、右から数える
    const at = [...ul.children].findIndex((row) => row.contains(document.activeElement));
    const nth = buttons(ul.children[at]).indexOf(document.activeElement);
    ul.replaceChildren(...rows);
    fold(ul);
    if (at < 0) return;
    const next = buttons(ul.children[Math.min(at, ul.children.length - 1)]);
    const card = ul.closest('.card');
    const head = card.querySelector('h2');
    head.tabIndex = -1;
    (next[nth] || next[0] || card.querySelector('input') || head).focus();
  }

  // 長い一覧は、はじめの 8 行だけ出し、押すたびに 100 行ずつ足す（クリアした人の「読む」一覧は 2,000 行になる）。
  // 1 度開いたら、描き直しても開いたまま
  const SHOWN = 8;
  const STEP = 100;
  const opened = new Map(); // 一覧 → 出してある行の数
  function fold(ul) {
    const at = opened.get(ul) || SHOWN;
    const rest = [...ul.children].slice(at);
    if (rest.length < 3) return; // 残りが 1・2 行なら、そのまま出す
    rest.forEach((e) => e.classList.add('hidden'));
    const some = rest.length > STEP;
    const more = li(btn(some ? `次の ${STEP} 件を見る（残り ${rest.length.toLocaleString('ja-JP')} 件）` : `残り ${rest.length} 件を見る`, () => {
      opened.set(ul, some ? at + STEP : Infinity);
      more.remove();
      rest.forEach((e) => e.classList.remove('hidden'));
      fold(ul);
      rest[0].querySelector('a, button').focus({ preventScroll: true });
    }, 'link'));
    more.className = 'more';
    ul.appendChild(more);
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
  // 1 件もないときの行
  function orNone(rows) {
    if (rows.length) return rows;
    const e = li(span('まだありません'));
    e.className = 'empty';
    return [e];
  }

  // ---- 強さ ----
  let turn = null;
  async function drawLevels() {
    const s = await SF.getSettings();
    // 開いたままでも、閉じた傘がひらく・予約の日が来る時刻に描き直す
    clearTimeout(turn);
    const next = SF.nextTurn(s, s.config);
    if (next) turn = setTimeout(drawLevels, Math.min(next - Date.now() + 200, 2 ** 31 - 1));
    const save = (patch) => SF.saveSettings(patch).then(drawLevels);
    SF.renderLevelPresets($('presets'), s.level, (v) => save({ level: v }));
    SF.renderLevelSegment($('levels'), s.level, (v) => save({ level: v }));

    $('closed').classList.toggle('hidden', s.state === 'on');
    $('reopen').classList.toggle('hidden', s.state === 'stopped');
    $('reopen').onclick = () => save({ level: SF.reopenLevel(s, s.config) });
    const at = SF.reopenTime(s, s.config);
    const say = {
      off: `いまは傘を閉じています。${at ? `${SF.timeText(at)} に、自動でひらきます。` : ''}`,
      cleared: 'クリアおめでとうございます。いまは何も隠していません。',
      stopped: s.stop ? SF.STOP_TEXT[s.stop.reason] + (s.stop.message ? ` ${s.stop.message}` : '') : '',
    }[s.state] || '';
    if ($('closed-text').textContent !== say) $('closed-text').textContent = say; // 同じ文を書き直すと、読み上げがまた鳴る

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
  // 眠っていたあいだに時間がきていることもあるので、この画面に戻ってきたときも描き直す
  document.addEventListener('visibilitychange', () => document.hidden || drawLevels());

  // ---- FF14 勢（登録した人）と、隠さない人（自分だけ） ----
  function personRow(handle, ...buttons) {
    const a = document.createElement('a');
    a.href = `https://x.com/${handle}`;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = '@' + handle;
    const grow = span('', 'grow');
    grow.appendChild(a);
    return li(grow, ...buttons);
  }
  function drawList(id, count, rows) {
    $(count).textContent = `${rows.length} 人`;
    refill($(id), orNone(rows));
  }
  async function drawPeople() {
    const { authors, trusted, listed } = await send({ type: 'listManualAuthors' });
    const change = (text, message) => btn(text, () => send(message));
    const mine = Object.keys(authors).filter((h) => authors[h] === true).sort();
    drawList('authors', 'author-count', mine.map((handle) => personRow(handle, change('登録を取り消す', { type: 'setAuthor', handle, isFF14: null }))));
    // 隠さない人。「FF14 をしていない人」と報告した人も、ここに入る（X の上の判定も同じ。content.js の trustedAuthors）
    const T = SF.TEXT.notFF14;
    const free = [...new Set([...Object.keys(trusted), ...Object.keys(authors).filter((h) => authors[h] === false)])].sort();
    drawList('trusted', 'trust-count', free.map((handle) =>
      personRow(
        handle,
        // みんなのリストに FF14 勢として入っている人だけ、まちがいを報告できる
        ...(authors[handle] === false ? [span(T.badge, 'badge no')] : listed.includes(handle) ? [change(T.label, { type: 'setAuthor', handle, isFF14: false })] : []),
        change('隠すように戻す', { type: 'setTrusted', handle, on: false })
      )
    ));
  }
  // 同じ人をもう一方の欄に入れたら、そちらへ移る（1 人は、どちらか 1 つ）
  for (const [formId, inputId, msgId, message, done] of [
    ['author-form', 'author-handle', 'author-msg', { type: 'setAuthor', isFF14: true }, (h) => `@${h} を FF14 勢に登録しました`],
    ['trust-form', 'trust-handle', 'trust-msg', { type: 'setTrusted', on: true }, (h) => `@${h} を「隠さない人」に追加しました`],
  ]) {
    $(formId).addEventListener('submit', async (e) => {
      e.preventDefault();
      const handle = $(inputId).value.trim().replace(/^@/, '');
      const r = await send(Object.assign({ handle }, message));
      if (!r || !r.ok) return msg(msgId, 'アカウント ID は英数字と _ の 15 文字以内で入力してください', false);
      $(inputId).value = '';
      await drawPeople(); // 上の一覧が 1 行伸びてから知らせる
      msg(msgId, done(handle.toLowerCase()), true);
    });
  }
  const lists = [drawPeople()]; // 開いた直後に描く一覧。そろうまで待つのは、いちばん下

  // ---- 自分の語（伏せて出す。状態は配布中か確認待ちだけ） ----
  let drawn = '';
  async function drawWords() {
    const [{ words }, { ended }] = await Promise.all([send({ type: 'listMyWords' }), SF.getSettings()]);
    // 送る控え（pending）は、語と関係なくても変わる。見えるものが同じなら、描き直さない（目のボタンで出した語が、ひとりでに伏せられる）
    const now = JSON.stringify([words, ended]);
    if (now === drawn) return;
    drawn = now;
    document.querySelectorAll('[data-until-end]').forEach((e) => e.classList.toggle('hidden', ended)); // 送ることと、待つことの説明
    $('word-count').textContent = `${words.length} 語`;
    refill($('words'), orNone(words.sort((a, b) => b.t - a.t).map((w) => {
      const [word, eye] = maskedWord(w.label || w.value);
      const local = w.local || (ended && !w.published); // 語の配布が終わったあとは、もう送らないし、待ってもいない
      return li(
        word,
        // 種類の札は、以前の版で登録した「FF14の話題の語」のときだけ出す（いま登録できるのはネタバレ語だけ）
        ...(w.kind === 'related' ? [span('FF14の話題の語', 'badge no')] : []),
        span(...(local ? ['このパソコンだけ', 'badge no'] : w.published ? ['みんなに配布中', 'badge ok'] : [w.later ? '明日から送ります' : '確認待ち', 'badge wait'])),
        eye,
        btn('取り消す', () => send({ type: 'removeMyWord', value: w.value, kind: w.kind }))
      );
    })));
  }
  async function drawKnown() {
    const { words } = await send({ type: 'listKnown' });
    $('known-count').textContent = `${words.length} 語`;
    refill($('known'), orNone(words.sort((a, b) => b.t - a.t).map((w) => {
      const [word, eye] = maskedWord(w.v);
      return li(word, eye, btn('戻す', () => send({ type: 'unmarkKnown', value: w.v })));
    })));
  }
  lists.push(drawKnown());
  $('word-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = $('word-input').value.trim();
    if (!value) return;
    // 答えを待っているあいだに次の語を打っていたら、消さない
    if ((await addWord({ value })) && $('word-input').value.trim() === value) $('word-input').value = '';
  });
  // 言葉は X の上・ポップアップと同じ（texts.js）。取り消しは、下の一覧でいつでもできる
  async function addWord(m) {
    const T = SF.TEXT.added;
    const r = await send(Object.assign({ type: 'addWord', kind: 'spoiler' }, m));
    const ok = !!r && r.ok;
    const share = ok && r.common ? [btn(T.share, () => addWord({ value: r.word, share: true }))] : [];
    // 上の一覧が 1 行伸びてから知らせる。保存のすぐあとに描いた一覧は、明日に回したことをまだ知らない
    if (ok) await drawWords();
    msg('word-msg', ok ? T.say(r, SF.CONFIG.DAILY_LIMIT) : T.failed(r && r.error), ok, ...share);
    if (document.activeElement === document.body) $('word-input').focus(); // 押した「みんなにも登録する」は、文といっしょに消えた
    return ok;
  }
  lists.push(drawWords());

  // ---- このパソコンのデータ ----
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
    $('ignored-note').classList.toggle('hidden', !st.ignored);
    drawMetrics(st.metrics);
  }
  const drawSend = async () => ($('send-metrics').checked = !!(await SF.getSettings()).sendMetrics);
  $('send-metrics').addEventListener('change', (e) => SF.saveSettings({ sendMetrics: e.target.checked }));
  $('reset-metrics').addEventListener('click', async () => {
    await send({ type: 'resetMetrics' });
    drawData();
  });
  $('clear-hidden').addEventListener('click', () => send({ type: 'clearManualHidden' }));
  $('clear-ignored').addEventListener('click', () => send({ type: 'clearIgnored' }));
  askTwice($('reset-all'), '本当にすべて消す', async () => {
    await send({ type: 'resetAll' });
    drawPeople();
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
    const cleared = s.state === 'cleared';
    $('later-count').textContent = `${items.length.toLocaleString('ja-JP')} 件`;
    $('later-clear').classList.toggle('hidden', !items.length);
    $('later-note').textContent = !items.length
      ? (s.features || {}).readLater === false
        ? 'いまは控えていません。「便利機能」でオンにすると、隠した投稿をここに控えて、クリアしたあとにまとめて読めます。'
        : '隠した投稿は、ここに控えておきます。ストーリーをクリアしたら、まとめて読めます。'
      : cleared
        ? 'クリアおめでとうございます。押すと X でその投稿を開きます。'
        : 'ストーリーをクリアしたら、傘を閉じたあとの画面で「ストーリーをクリアした」を選ぶと、ここから読めます（それまでは開けません）。';
    refill($('later'), !cleared ? [] : items.map((it) => {
      const a = document.createElement('a');
      a.href = `https://x.com/${encodeURIComponent(it.h)}/status/${encodeURIComponent(it.id)}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'grow';
      a.textContent = `@${it.h} の投稿`;
      const when = span(new Date(it.t).toLocaleDateString('ja-JP'), 'sub');
      return li(a, span(SF.TEXT.later[it.r] || '', 'tag'), when, btn('消す', () => send({ type: 'removeReadLater', id: it.id })));
    }));
  }
  askTwice($('later-clear'), '本当にすべて消す', () => send({ type: 'removeReadLater' }));
  // 一覧は、保存が変わったら描き直す（この画面で押したときも、X の上やポップアップで変えたときも）
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.readLater || ch.readLaterOld || ch.settings) drawLater();
    if (ch.settings || ch.remoteConfig) drawLevels();
    if (ch.settings) {
      drawFeatures();
      drawSend();
    }
    // 「FF14 をしていない人だと報告」は、みんなのリストにいる人だけに出す。配布が終わる日（remoteConfig）が変わったら、
    // そのボタンも、送る・待っているという説明も変わる
    if (ch.manualAuthors || ch.trustedAuthors || ch.shared || ch.remoteConfig) drawPeople();
    if (ch.myWords || ch.pending || ch.shared || ch.remoteConfig) drawWords(); // pending: 「明日から送ります」になるかどうか
    if (ch.knownWords) drawKnown();
    if (ch.manualHidden || ch.ignoredWords) drawData();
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
  // メニューや「まとめて読む」で選んだ欄は、自分で動かすまで印を付けたままにする（終わりのほうの欄は画面の上まで送れず、別の欄に印が付くため）。
  // 自分で動かしたかは、操作で見る（位置で見ると、ブラウザーが欄まで送っている途中を「動かした」と取りちがえる）
  let picked = location.hash.slice(1);
  let moved = false;
  for (const ev of ['wheel', 'touchmove', 'keydown', 'pointerdown']) {
    addEventListener(ev, () => {
      moved = true;
      picked = '';
    }, { capture: true, passive: true });
  }
  for (const a of links) a.addEventListener('click', () => mark((picked = a.hash.slice(1))));
  const seen = new Map();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) seen.set(e.target.id, e.isIntersecting);
      const now = picked || links.map((a) => a.hash.slice(1)).find((id) => seen.get(id));
      if (now) mark(now);
    },
    { rootMargin: '-10% 0px -55% 0px' }
  );
  document.querySelectorAll('main .card[id]').forEach((c) => io.observe(c));
  mark(picked || 'sec-level');

  Promise.all([...lists, drawFeatures(), drawSend(), drawLater(), drawData()]).then(() => {
    // 「まとめて読む」など、欄を指定して開いたとき: 上の一覧が伸びたぶんだけずれるので、出そろってから合わせ直す（自分で動かしていたら触らない）
    const to = location.hash && document.getElementById(location.hash.slice(1));
    if (to && !moved) to.scrollIntoView();
    document.documentElement.classList.add('smooth');
    performance.mark('sf-ready'); // 速さの試験で使う印（開いてから、全部の欄が出そろった時刻）
  });
})();
