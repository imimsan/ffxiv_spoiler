// ポップアップ（仕様 2.5 / 2.6 / 2.16 / 2.23）
//   大きな傘でひらく・閉じる。閉じるのは 5 秒数えてから（その間にもう一度押すと取り消し）。閉じたあとは「いつまで」を選べ、
//   決めた時刻に自分でひらく（shared/remote-config.js の effectiveLevel）。「クリアした」は、閉じるのとは別に選ぶ。
//   強さは 3 つから選ぶ（1〜5 は「細かく」）。その場で語を登録でき、登録数はたたんでおく
(function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  const show = (id, on) => $(id).classList.toggle('hidden', !on);
  // 変わったときだけ書く（同じ文を書き直すと、読み上げが何度も鳴るため）
  const text = (id, v) => $(id).textContent !== v && ($(id).textContent = v);
  const fmt = (n) => Number(n || 0).toLocaleString('ja-JP');
  // 押すと消えるボタンに、フォーカスを置き去りにしない: 並べた順で、いま見えている最初のものへ移す
  const moveTo = (...ids) => ids.map($).find((e) => e.checkVisibility()).focus();
  $('title').textContent = SF.CONFIG.APP_NAME;
  document.title = SF.CONFIG.APP_NAME;

  const send = (msg) => chrome.runtime.sendMessage(msg);
  const HOUR = 3600000;
  let cur = null; // いまの設定（SF.getSettings の答え。state が傘の状態）
  let st = null; // 背景からの状態（getStatus の答え）
  let tab = null; // いま見ているタブ: null（X ではない・まだ聞いていない）| { count } | { trouble }

  // このタブで効いていないとき
  const TROUBLE = {
    // 拡張機能が新しくなる前から開いていて、返事がない
    stale: { text: 'この X は、更新の前に開いたままです。', go: 'X を読み込み直して守る' },
    // ブラウザーの設定で、X を見る許可が外れている
    denied: { text: 'ブラウザの設定で、X を見る許可が外れています。', go: 'X を見ることを許可する' },
  };

  async function save(patch) {
    cur = await SF.saveSettings(patch);
    render();
  }

  // 強さを選び直したら、いまの節目の案内は済んだことにする（設定の書き込みが重ならないよう順に）。
  // 閉じるまで数えているあいだに選んだ人は、まだ守っていてほしい人なので、数えるのもやめる
  async function chooseLevel(v) {
    if (countdown) stopCount();
    if (cur.state === 'on' && st && st.review) {
      await send({ type: 'reviewSeen', day: st.review });
      st.review = null;
    }
    await save({ level: v });
    askSoon();
  }

  // ---------- 傘のスイッチ ----------
  const OFF_SECONDS = 5;
  let countdown = null; // { end, timer }

  function tick() {
    const leftMs = Math.max(0, countdown.end - Date.now());
    const sec = Math.ceil(leftMs / 1000);
    $('power').style.setProperty('--left', String(leftMs / (OFF_SECONDS * 1000)));
    text('power-label', String(sec));
    text('status', `傘を閉じるまで ${sec} 秒`);
    if (leftMs <= 0) finishClose();
  }
  function startClose() {
    countdown = { end: Date.now() + OFF_SECONDS * 1000, timer: setInterval(tick, 100) };
    render();
    tick();
  }
  function stopCount() {
    clearInterval(countdown.timer);
    countdown = null;
  }
  function cancelClose() {
    if (!countdown) return;
    stopCount();
    render();
    text('status-sub', `取り消しました。「${SF.levelName(cur.level)}」のまま守っています`);
  }
  function finishClose() {
    stopCount();
    if (document.activeElement === $('power-cancel')) $('power').focus(); // 消えるボタンに置き去りにしない
    // 閉じる長さは「1 時間」から始める。閉じたのを忘れて読んでしまったネタバレは元に戻せないが、早くひらいたのは押せば直せる
    save({ level: 0, offUntil: Date.now() + HOUR });
  }
  // ひらくのは待たせない。すぐ、閉じる前の強さで守る
  const open = () => chooseLevel(SF.reopenLevel(cur, cur.config));

  $('power').addEventListener('click', (e) => {
    if (!cur || cur.state === 'stopped') return;
    if (countdown) return cancelClose();
    if (cur.state !== 'on') return open();
    if (e.detail < 2) startClose(); // 続けて 2 回押してひらいた人の傘を、すぐ閉じはじめない
  });
  $('power-cancel').addEventListener('click', () => {
    cancelClose();
    $('power').focus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && countdown) {
      e.preventDefault(); // ポップアップは閉じず、傘を閉じるのを取り消す
      cancelClose();
    }
  });
  $('reopen').addEventListener('click', async () => {
    await open();
    $('power').focus();
  });
  $('clear-go').addEventListener('click', async () => {
    await save({ level: 0, clearedAt: Date.now(), offUntil: null });
    $('power').focus();
  });

  // ---------- いつまで閉じるか ----------
  const atSix = (t) => new Date(t).toTimeString().startsWith('06:00:00');
  function untilOf(s) {
    if (s.offUntil === 'start') return 'start';
    if (!s.offUntil) return 'none';
    return atSix(s.offUntil) ? 'morning' : 'hour';
  }
  function untilTime(v) {
    if (v === 'start') return 'start';
    if (v === 'hour') return Date.now() + HOUR;
    if (v === 'none') return null;
    const d = new Date();
    if (d.getHours() >= 5) d.setDate(d.getDate() + 1); // 次に来る朝 6 時（1 時間は空ける）
    d.setHours(6, 0, 0, 0);
    return d.getTime();
  }
  let dropped = null; // 「ずっと」を選んで終わりにした予約。ほかの長さに選び直したら戻す
  function renderUntil() {
    const start = SF.startTime(cur.config);
    const items = [
      { v: 'hour', name: '1 時間' },
      { v: 'morning', name: '朝 6 時' },
      ...(Date.now() < start ? [{ v: 'start', name: dayText(start), label: `${dayText(start)} まで（アーリーアクセスの日）` }] : []),
      { v: 'none', name: 'ずっと' },
    ];
    SF.renderChoices($('until'), items, untilOf(cur), (v) => {
      const patch = { offUntil: untilTime(v) };
      // 「ずっと」を選んだら、その日から強くする予約も終わり（残すと、設定ページだけが「上げます」と言い続ける）
      if (v === 'none') {
        dropped = cur.startLevel || dropped;
        patch.startLevel = null;
      } else if (dropped && !cur.startLevel) patch.startLevel = dropped;
      save(patch);
    });
  }

  // ---------- 描く ----------
  const dayText = (t) => `${new Date(t).getMonth() + 1}/${new Date(t).getDate()}`;

  function daysText(d) {
    if (d.early > 0) return `アーリーアクセスまであと ${d.early} 日`;
    // 始まるのは夕方（18 時ごろ）。0 時から「中」と言い切らない
    if (d.day < 1) return Date.now() - SF.startTime(cur.config) < 24 * HOUR ? 'アーリーアクセスは今日から' : `アーリーアクセス中・発売まであと ${1 - d.day} 日`;
    if (cur.ended) return `発売から ${d.day} 日目・語の配布は終わりました`;
    return `発売から ${d.day} 日目${d.left <= 14 ? `・語の配布は、あと ${d.left} 日` : ''}`;
  }

  /** 時間の長さを、数字 1 つと単位にする。残りの日数は、見出しの「あと N 日」と同じ切り上げ。過ぎた日数は切り捨て */
  function span(ms, round = Math.ceil) {
    const min = Math.max(1, Math.round(ms / 60000));
    if (min < 60) return [String(min), '分'];
    if (min < 48 * 60) return [String(Math.round(min / 60)), '時間'];
    return [String(round(min / 1440)), '日'];
  }

  /** 大きな数字 1 つ。いちばん知りたいものに、状態で入れ替える */
  function bigNumber(trouble) {
    if (cur.state === 'stopped') return ['', '', '今は何も隠しません'];
    if (cur.state === 'off') {
      const at = SF.reopenTime(cur, cur.config);
      if (at) return [...span(at - Date.now()), `${SF.timeText(at)} に、自動でひらきます`];
      if (cur.offAt) return [...span(Date.now() - cur.offAt, Math.floor), '前から、何も隠していません'];
      return ['', '', '何も隠していません'];
    }
    if (trouble) return ['', '', trouble.text];
    if (!st) return null; // まだ読み込み中
    const hits = Math.max(st.hits, (tab && tab.count) || 0);
    if (cur.state === 'cleared') return hits ? [fmt(hits), '件', 'ここまでにはじいた投稿'] : ['', '', 'もう何も隠していません'];
    if (hits) return [fmt(hits), '件', 'これまでにはじいた投稿'];
    // まだ何もはじいていないうちは、いつ始まるか。始まってからは、見張っている語の数
    if (countsDays()) return [fmt(st.days.early), '日', 'アーリーアクセスまで'];
    return [fmt(counts().spoiler), '語', 'ネタバレ語を見張っています'];
  }
  // 大きな数字が、アーリーアクセスまでの日数になるか
  const countsDays = () => !!st && !!st.days && st.days.early > 0 && cur.state === 'on' && !Math.max(st.hits, (tab && tab.count) || 0);
  // 配布リストを受け取っていない間は、同梱の初期リストの数を使う
  const counts = () => (st.shared && st.shared.counts) || st.initial;

  let drawn = null; // 前に描いた状態
  let drawnLevel = null; // 前に描いた強さ
  function render() {
    if (!cur) return;
    const { state } = cur;
    const on = state === 'on';
    const trouble = on && !countdown ? TROUBLE[tab && tab.trouble] : null;
    const back = SF.levelName(SF.reopenLevel(cur, cur.config));
    document.body.classList.toggle('is-off', state === 'off' || state === 'stopped' || !!trouble);
    document.body.classList.toggle('is-trouble', !!trouble);
    document.body.classList.toggle('is-cleared', state === 'cleared');
    document.body.classList.toggle('is-counting', !!countdown);

    // 傘
    const p = $('power');
    p.classList.toggle('off', !on);
    p.classList.toggle('counting', !!countdown);
    p.setAttribute('aria-checked', String(on));
    p.disabled = state === 'stopped';
    p.title = countdown || state === 'stopped' ? '' : on ? '押すと、5 秒数えてから傘を閉じます' : `押すと、すぐ「${back}」で守ります`;
    text('power-tag', state === 'stopped' ? '停止中' : on ? 'オン' : 'オフ');
    show('power-tag', !trouble);
    show('power-cancel', !!countdown);
    if (!countdown) {
      text('power-label', '');
      text('status', trouble ? '守れていません' : { on: '守っています', off: '傘を閉じています', cleared: 'クリアおめでとう！', stopped: '停止中' }[state]);
    }
    show('count-note', !!countdown);
    text('status-sub', countdown
      ? '5 秒後に傘を閉じます。もう一度押すと取り消せます'
      : trouble ? trouble.text
        : { on: `強さは「${SF.levelName(cur.level)}」。傘を押すと、5 秒後に閉じます`, stopped: '今は何も隠しません' }[state]
          || `${state === 'cleared' ? 'クリアおめでとう！' : ''}何も隠していません。傘を押すと、すぐ「${back}」で守ります`);
    const big = bigNumber(trouble);
    if (big) {
      text('big-num', big[0]);
      text('big-unit', big[1]);
      text('big-label', big[2]);
      show('big', !!big[0]);
      $('big').classList.toggle('long', big[0].length > 5);
      $('big').classList.toggle('longer', big[0].length > 7);
    }
    show('tabcount-box', on && !!tab && tab.count >= 0);
    if (tab && tab.count >= 0) text('tabcount', fmt(tab.count));

    // このタブで効いていないとき・閉じている間・緊急停止と提供の終わり（仕様 2.15）
    show('tab-alert', !!trouble);
    if (trouble) text('tab-alert-go', trouble.go);
    show('off-box', state === 'off');
    if (state === 'off') renderUntil();
    text('reopen-level', `「${back}」で守ります`);
    show('clear-go', Date.now() >= SF.startTime(cur.config)); // 始まる前にクリアはできない
    show('stop', state === 'stopped' || (cur.ended && state === 'on' && !countdown));
    if (cur.stop) text('stop', SF.STOP_TEXT[cur.stop.reason] + (cur.stop.message ? ` ${cur.stop.message}` : ''));
    else if (cur.ended) text('stop', SF.STOP_TEXT.ended);

    // 強さ
    show('strength', on);
    SF.renderLevelPresets($('presets'), cur.level, chooseLevel);
    SF.renderLevelSegment($('levels'), cur.level, chooseLevel);
    text('level-name', SF.levelName(cur.level)); // 2・4 は数字だけになるので、名前を見出しに添える
    // 2・4 は 3 つの中にないので「細かく」を開いて見せる。たたみ直した人には、強さが変わるまで開き直さない
    if (cur.level !== drawnLevel && (cur.level === 2 || cur.level === 4)) $('fine').open = true;
    drawnLevel = cur.level;
    $('cover').replaceChildren(...SF.COVERAGE.map(coverItem));

    renderNotices(on && !trouble && !cur.ended); // 終わったあとは「クリアしたら傘を閉じて」の案内だけにする

    // 日数・クリアしたら読む・登録
    const d = st && st.days;
    // 大きな数字が同じ日数のときは、上の 1 行では繰り返さない
    const same = state === 'off' ? cur.offUntil === 'start' : countsDays() && !trouble && !countdown;
    show('days', !!d && state !== 'stopped' && !same);
    if (d) text('days', daysText(d));
    show('later-box', state === 'cleared' && !!st && st.readLater > 0);
    if (st) text('later-num', fmt(st.readLater));
    // クリアした人には、登録の欄を最初から開いておく。閉じているだけの間は、数の行をしまって高さを空ける
    show('stats-box', state !== 'off');
    text('add-title', state === 'cleared' && !cur.ended ? '次の人の傘になる（ネタバレ語を登録）' : 'ネタバレ語を登録する');
    text('add-note', cur.ended ? '3 文字以上。みんなへの配布は終わったので、このパソコンだけで使います。' : '3 文字以上。ほかの人も登録すると、みんなに配られます。');
    if (state !== drawn && (state === 'cleared' || drawn === 'cleared')) $('add-box').open = state === 'cleared';
    drawn = state;
    if (st) renderStats();
  }

  function coverItem(c) {
    const on = cur.level >= c.min;
    const li = document.createElement('li');
    li.className = on ? 'on' : '';
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = on ? '（隠す）' : '（隠さない）';
    li.append(c.text, sr);
    return li;
  }

  /** お知らせは 1 つだけ: 発売からの節目の見直し（仕様 2.21。自動ではゆるめない）か、アーリーアクセスの日から強くする予約 */
  function renderNotices(on) {
    const review = (on && st && st.review) || null;
    const offer = on && !review ? SF.startOffer(cur, cur.config) : null;
    show('review-box', !!review);
    if (review) text('review-day', `発売から ${review} 日目です。`);
    show('offer-box', !!offer);
    if (offer) {
      text('offer-day', `${dayText(SF.startTime(cur.config))} から`);
      text('offer-ask', `「${SF.levelName(offer)}」に上げますか？`);
    }
    const booked = on && Date.now() < SF.startTime(cur.config) && cur.startLevel > cur.level;
    show('booked', !!booked);
    if (booked) text('booked-text', `${SF.dateText(SF.startTime(cur.config))} から「${SF.levelName(cur.startLevel)}」に上げます`);
  }
  $('review-ok').addEventListener('click', async () => {
    await send({ type: 'reviewSeen', day: st.review });
    st.review = null;
    render();
    moveTo('power');
  });
  // 「予約を取り消す」は説明（booked-text）といっしょに読まれるので、フォーカスを移すだけで、何を予約したかも伝わる
  const book = (patch) => save(patch).then(() => moveTo('booked-no', 'offer-ok', 'power'));
  $('offer-ok').addEventListener('click', () => book({ startLevel: SF.startOffer(cur, cur.config) }));
  $('offer-no').addEventListener('click', () => book({ startAsked: SF.startOffer(cur, cur.config) }));
  $('booked-no').addEventListener('click', () => book({ startLevel: null }));

  function ago(t) {
    if (!t) return 'まだ受け取っていません';
    const min = Math.floor((Date.now() - t) / 60000);
    if (min < 1) return '最終更新 たった今';
    if (min < 60) return `最終更新 ${min} 分前`;
    const h = Math.floor(min / 60);
    return h < 24 ? `最終更新 ${h} 時間前` : `最終更新 ${new Date(t).toLocaleDateString('ja-JP')}`;
  }
  function renderStats() {
    const c = counts();
    text('c-spoiler', fmt(c.spoiler));
    text('c-authors', fmt(c.authors));
    text('c-mine', fmt(st.mine.spoiler + st.mine.related + st.mine.ff14));
    text('stats-sum', `ネタバレ語 ${fmt(c.spoiler)}`);
    show('sync', !cur.ended); // 語の配布が終わったら、受け取るものがない
    text('sync-info', ago(st.shared && st.shared.fetchedAt) + (st.pending && !cur.ended ? `・未送信 ${st.pending} 件` : ''));
  }

  // ---------- いま見ているタブ ----------
  const onlyActive = () => chrome.tabs.query({ active: true, currentWindow: true }).then((t) => t[0]);
  // 開いているタブの X に聞く。X なのに返事がなければ「守っています」と言い切らず、直し方を出す
  async function askTab() {
    if (cur.state !== 'on') return null;
    const [t, allowed] = await Promise.all([
      onlyActive().catch(() => null),
      chrome.permissions.contains({ origins: ['https://x.com/*'] }).catch(() => true),
    ]);
    if (!allowed) return { trouble: 'denied' };
    if (!t || !/^https:\/\/(x|twitter)\.com\//.test(t.url || '')) return null;
    for (let i = 0; i < 4; i++) {
      if (i) await new Promise((ok) => setTimeout(ok, 250)); // 読み込み中かもしれないので、少しだけ待つ
      const r = await chrome.tabs.sendMessage(t.id, { type: 'tabCount' }).catch(() => null);
      if (r && typeof r.count === 'number') return { count: r.count };
    }
    return t.status === 'loading' ? null : { trouble: 'stale' };
  }
  // 強さを変えたら、少し待って（X が判定し直してから）このタブの件数を聞き直す
  let askTimer = null;
  function askSoon() {
    clearTimeout(askTimer);
    askTimer = setTimeout(async () => {
      tab = await askTab();
      render();
    }, 600);
  }
  $('tab-alert-go').addEventListener('click', async () => {
    if (tab.trouble === 'denied') {
      // 許可が戻ると、背景が開いている X のタブに差し込む（許可の画面が出るとポップアップは閉じるので、ここでは待たない）
      if (!(await chrome.permissions.request({ origins: chrome.runtime.getManifest().host_permissions }))) return;
    } else {
      const t = await onlyActive();
      if (t) await chrome.tabs.reload(t.id);
    }
    window.close();
  });

  async function refresh() {
    // 設定・数・タブの様子は同時に聞き、そろったものから出す（返事のないタブを待たない）
    const status = send({ type: 'getStatus' });
    cur = await SF.getSettings();
    render();
    const asked = askTab();
    st = (await status) || st;
    render();
    performance.mark('sf-ready'); // 速さの試験で使う印（開いてから、数まで出そろった時刻）
    tab = await asked;
    // X のタブは聞かれると、まだ送っていない数を背景に渡してから答える。その数も入れて出し直す
    if (tab && tab.count) st = (await send({ type: 'getStatus' })) || st;
    render();
    performance.mark('sf-tab'); // 試験で使う印（タブの様子まで出した時刻）
  }
  // 閉じている間は、残りの時間を進める。時間がきたら、開いたままのポップアップもひらいた傘に変わる
  setInterval(async () => {
    if (!cur || cur.state !== 'off') return;
    cur = await SF.getSettings();
    if (cur.state === 'on') tab = await askTab(); // 時間がきてひらいた。このタブで効いているかも確かめる
    render();
  }, 10000);

  // ---------- お知らせ（ポップアップの中に出す。X の画面と同じ言い方） ----------
  let toastTimer = null;
  function toast(text, { ms = 4000, actions = [] } = {}) {
    clearTimeout(toastTimer);
    const row = $('toast-actions');
    const using = row.contains(document.activeElement);
    $('toast-text').textContent = text;
    row.replaceChildren(...actions.map(([label, fn]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small';
      b.textContent = label;
      b.addEventListener('click', fn, { once: true }); // 続けて押しても 1 回だけ
      return b;
    }));
    $('toast').classList.remove('hidden');
    if (using && actions.length) row.firstChild.focus();
    else if (using) moveTo('add-word', 'power');
    toastTimer = setTimeout(() => {
      if (row.contains(document.activeElement)) moveTo('add-word', 'power');
      $('toast').classList.add('hidden');
    }, ms);
  }
  // 利用者が登録するのは「ネタバレ語」だけ。種類の切り替えはしない（2026-12-20 決定。関連語は運営のリストだけ）。
  // 登録した結果を伝える。8 秒のあいだは取り消せる（みんなに送るのも 8 秒後）。言葉は X の上と同じ（texts.js）
  const T = SF.TEXT.added;
  function toastAdded(r) {
    if (!r || !r.ok) return toast(T.failed(r && r.error));
    // 閉じている間は、自分の画面では隠れないことを書き添える（「登録したのに隠れない」と迷わないように）
    const note = cur && cur.level <= 0 ? '（いまは傘を閉じているので、自分の画面では隠しません）' : '';
    toast(T.say(r, SF.CONFIG.DAILY_LIMIT) + note, {
      ms: r.holdMs || 8000,
      actions: [
        // 人の名前が、たまたまふだんの言葉と同じこともある
        ...(r.common ? [[T.share, async () => toastAdded(await send({ type: 'addWordHeld', value: r.word, share: true }))]] : []),
        [T.undo, async () => {
          await send(r.local ? { type: 'removeMyWord', value: r.word } : { type: 'changeHeld', value: r.word, kind: null });
          toast(T.undone(r.word));
          refresh();
        }],
      ],
    });
  }

  // その場で登録する（二重に送らない）
  let adding = false;
  $('add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (adding) return;
    const input = $('add-word');
    const value = input.value.trim();
    if (!value) return input.focus();
    adding = true;
    try {
      const r = await send({ type: 'addWordHeld', value, kind: 'spoiler' });
      toastAdded(r);
      if (!r || !r.ok) return;
      input.value = '';
      refresh();
    } finally {
      adding = false;
    }
  });

  // たたんだ 2 行は、片方を開いたらもう片方を閉じる（カードの高さに収めるため）
  const folds = [$('add-box'), $('stats-box')];
  for (const f of folds) {
    f.addEventListener('toggle', () => {
      if (f.open) folds.forEach((o) => o !== f && (o.open = false));
    });
  }
  // 「みんなの登録」の数の説明。Esc で閉じ、カーソルが離れるか選び直すとまた出せる
  for (const tile of document.querySelectorAll('.stats .stat')) {
    const again = () => tile.classList.remove('tip-closed');
    tile.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || tile.classList.contains('tip-closed')) return;
      e.preventDefault(); // ポップアップ自体は閉じない
      e.stopPropagation();
      tile.classList.add('tip-closed');
    });
    tile.addEventListener('mouseleave', again);
    tile.addEventListener('blur', again);
  }

  // 押したら「更新しています…」→ 結果（受け取った・変わりなし・つながらない）を出す
  let syncing = false;
  $('sync').addEventListener('click', async () => {
    if (syncing) return; // disabled にすると、押したボタンからフォーカスが外れる
    syncing = true;
    const msg = $('sync-msg');
    $('sync').textContent = '更新しています…';
    show('sync-msg', false);
    show('sync-info', true);
    const r = await send({ type: 'syncNow' }).catch(() => null);
    syncing = false;
    $('sync').textContent = '今すぐ更新';
    if (r) st = r;
    render();
    const res = (r && r.syncResult) || {};
    msg.textContent = !res.ok
      ? 'つながりませんでした（あとで自動で受け取ります）'
      : res.changed
        ? '新しい登録を受け取りました'
        : '最新です（新しい登録はありません）';
    msg.classList.toggle('ng', !res.ok);
    show('sync-msg', true);
    show('sync-info', false);
  });
  // 登録ページを開く。#ext= で自分の ID を渡すので、ストアの ID が決まる前や手元で読み込んだ版でもサイトとつながる（仕様 2.22）
  $('open-site2').addEventListener('click', () =>
    chrome.tabs.create({ url: new URL(`register.html#ext=${chrome.runtime.id}`, SF.CONFIG.SITE_URL).toString() }));
  $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('open-guide').addEventListener('click', () => chrome.tabs.create({ url: new URL('guide.html', SF.CONFIG.SITE_URL).toString() }));
  $('open-later').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#sec-later') }));

  SF.renderPalettePicker($('palette'), { mini: true });
  refresh();
})();
