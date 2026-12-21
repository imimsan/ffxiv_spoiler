// X の画面に判定結果を当てる（仕様 2.3 / 2.4 / 2.6 / 2.8 / 2.15 / 5.5）。
(function () {
  const SF = globalThis.SF;
  const html = document.documentElement;

  // 読み込み直後から安全側: 設定を読むまで投稿はぼかしておく
  html.classList.add('sf-on', 'sf-hide-trends');

  let config = SF.sanitizeConfig(null); // 遠隔設定（届くまでは同梱の初期値）
  let sel = config.selectors; // いま使っている画面の目印
  let usingFallbackSelectors = false;
  let ctx = null; // 判定に使う状態
  let features = { following: true, compose: true, readLater: true, recommend: true };
  let stopped = false;
  let gen = 0; // リストや設定が変わるたびに増やす（判定し直しの合図）
  // 投稿 ID → 判定結果（手元のみ・ページ内）。X はスクロールで投稿を作り直すので、戻ってきた投稿は判定し直さない。
  // 古いものから捨てて、数を一定に保つ
  const resultCache = new Map();
  const CACHE_MAX = 3000;
  function remember(id, entry) {
    resultCache.delete(id);
    resultCache.set(id, entry);
    if (resultCache.size > CACHE_MAX) resultCache.delete(resultCache.keys().next().value);
  }
  const revealed = new Set(); // 「表示する」を押した投稿（再読み込みまで表示したまま）
  const revealedWhy = new Map(); // 開いた投稿 → 隠していた理由（「この語を外す」用）
  // 一度見た（「表示する」か「5 秒だけ見る」を押した）隠した投稿 → 隠した理由。
  // 「隠しすぎ」「この語は間違い」は、中身を見てから出す（見る前には判断できないため）
  const viewed = new Map();
  const feedbackDone = new Set();
  const peeking = new Map(); // 「5 秒だけ見る」中の投稿 → 戻す時刻
  const PEEK_MS = 5000;
  const counted = new Set(); // 計測で数えた投稿（同じ投稿の再描画を二重に数えない）
  const relatedSent = new Set();
  // 増え続けないよう、大きくなったら空にする（数え直しが少し起きるだけ）
  const capSet = (set) => {
    if (set.size > CACHE_MAX) set.clear();
  };
  let metricsDelta = null;

  // ---------- 拡張機能とのやりとり ----------

  function send(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch (e) {
      // 拡張機能が更新・再読み込みされた
      return Promise.resolve(null);
    }
  }

  const STATE_KEYS = ['settings', 'shared', 'myWords', 'ignoredWords', 'manualAuthors', 'manualHidden', 'authorStats', 'remoteConfig', 'knownWords'];

  // FF14 の話題を投稿した回数（投稿者ごと）。背景が保存するたびに変わるので、読み込み直さずに差し替える
  let authorStats = {};

  // 判定に効く値をまとめた文字列。変わったときだけ全部の投稿を判定し直す
  let fullSig = null;
  let lastSelectors = null;

  async function loadState() {
    const s = await chrome.storage.local.get(STATE_KEYS);
    config = SF.sanitizeConfig(s.remoteConfig && s.remoteConfig.body);
    sel = usingFallbackSelectors ? SF.DEFAULT_CONFIG.selectors : config.selectors;
    relevantSel = [sel.text, sel.user, sel.media, sel.card].join(', ');
    applyDynamicCss();
    const stop = SF.stopState(config);
    const shared = s.shared || {};
    const my = SF.decode(s.myWords, []);
    // 同梱の初期リストは、配布リストをまだ取得していないときだけ使う
    // （サーバーは同じ初期リストを開発者登録として持つので、開発者の取り消しが効くようにする）
    const init = shared.version ? { spoiler: '', related: '', authors: '' } : SF.INITIAL_LISTS;
    const words = (kind, ...lists) =>
      [...new Set([].concat(...lists, my.filter((w) => w.kind === kind).map((w) => w.v)))].filter(Boolean);
    const prevStats = authorStats;
    authorStats = s.authorStats || {};
    // 便利機能（仕様 2.21）。設定ページでそれぞれ切れる。既定はすべてオン
    features = Object.assign({ following: true, compose: true, readLater: true, recommend: true }, (s.settings && s.settings.features) || {});
    stopped = !!stop;
    // 色（ライト・ダーク・パステルブルー・パステルピンク）。設定ページとポップアップで選ぶ
    const palette = s.settings && s.settings.palette;
    const pal = ['light', 'dark', 'blue', 'pink'].includes(palette) ? palette : 'blue';
    // 同じ値でも書くとページ全体の見た目の計算がやり直しになるので、変わったときだけ書く
    if (html.dataset.sfPalette !== pal) html.dataset.sfPalette = pal;
    const prev = ctx;
    const next = {
      // 緊急停止中・終了後は何もしない（仕様 2.15）
      level: stop ? 0 : SF.effectiveLevel(s.settings, config),
      spoilerWords: words('spoiler', SF.decode(init.spoiler, []), SF.decode(shared.spoiler, [])),
      relatedWords: words('related', SF.decode(init.related, []), SF.decode(shared.related, [])),
      // 「この語は間違い」と「この語を外す」にした語は、この端末では使わない
      ignoredWords: new Set([].concat(SF.decode(s.ignoredWords, []), SF.decode(s.knownWords, []).map((w) => w.v))),
      sharedAuthors: new Set([].concat(SF.decode(init.authors, []), SF.decode(shared.authors, []))),
      manualAuthors: s.manualAuthors || {},
      manualHidden: new Set(Array.isArray(s.manualHidden) ? s.manualHidden : []), // 壊れた値でも止まらない
      // みんなが「ネタバレが見えた」と報告した投稿の ID（そろったものだけ配られる）
      sharedHidden: new Set(SF.decode(shared.posts, []).filter((x) => typeof x === 'string')),
      relatedPostCount: (h) => (authorStats[h] ? authorStats[h].length : 0),
      worlds: config.worlds,
      autoRelatedPosts: config.autoRelatedPosts,
      autoAuthorAction: config.autoAuthorAction,
      cache: resultCache,
    };
    const sig = JSON.stringify([
      next.level,
      next.spoilerWords,
      next.relatedWords,
      [...next.ignoredWords].sort(),
      [...next.sharedAuthors].sort(),
      next.worlds,
      next.autoRelatedPosts,
      next.autoAuthorAction,
      sel,
    ]);
    ctx = next;
    html.classList.toggle('sf-on', ctx.level > 0);
    html.classList.toggle('sf-hide-trends', ctx.level >= 1);
    html.classList.toggle('sf-hide-reco', ctx.level >= 1 && features.recommend);
    showStopBanner(stop);
    scheduleChecks();
    if (sig !== fullSig) {
      // 語の一覧・レベル・目印が変わった: 全部の投稿を判定し直す（見えている投稿から）
      fullSig = sig;
      gen += 1;
      resultCache.clear();
      rejudgeAll(!prev);
      if (lastSelectors !== JSON.stringify(sel)) {
        lastSelectors = JSON.stringify(sel);
        scheduleVerify();
      }
      return;
    }
    // ほかは、変わった投稿者・投稿だけ判定し直す
    const handles = new Set();
    const ma = prev.manualAuthors;
    const mb = next.manualAuthors;
    for (const h of new Set([...Object.keys(ma), ...Object.keys(mb)])) if (ma[h] !== mb[h]) handles.add(h);
    for (const h of crossedAuthors(prevStats, authorStats)) handles.add(h);
    const ids = new Set();
    for (const id of prev.manualHidden) if (!next.manualHidden.has(id)) ids.add(id);
    for (const id of next.manualHidden) if (!prev.manualHidden.has(id)) ids.add(id);
    for (const id of prev.sharedHidden) if (!next.sharedHidden.has(id)) ids.add(id);
    for (const id of next.sharedHidden) if (!prev.sharedHidden.has(id)) ids.add(id);
    if (handles.size || ids.size) rejudgeSome(handles, ids);
  }

  // 自動で FF14 勢になる回数に、今回届いた人
  function crossedAuthors(before, after) {
    const need = config.autoRelatedPosts;
    return Object.keys(after).filter((h) => (after[h] || []).length >= need && ((before && before[h]) || []).length < need);
  }

  // 遠隔設定の目印で CSS を足す（同梱の content.css は初期値の目印で書いてある）
  let dynStyle = null;
  function applyDynamicCss() {
    if (!dynStyle) {
      dynStyle = document.createElement('style');
      dynStyle.dataset.sf = 'dynamic';
      html.appendChild(dynStyle);
    }
    const css = [
      `html.sf-on :is(${sel.article}):not([data-sf-done]) { visibility: hidden !important; pointer-events: none !important; }`,
      `html.sf-hide-trends :is(${sel.trends}) { display: none !important; }`,
      // 隠した投稿で名前の行を残すときの念のため: 目印が付く前に X が描き直しても、本文と画像は出さない
      `[data-sf-action="hide"][data-sf-head] :is(${sel.text}, ${sel.media}):not(:is(${sel.user}, [data-sf-headrow]) *):not([data-sf-headrow]) { display: none !important; }`,
      `html.sf-hide-reco.sf-reco-page :is(${sel.recommend}) { display: none !important; }`,
      // 画像・動画の「傘のカバー」（content.css と同じ。遠隔設定の目印にも当てる）
      `:where([data-sf-action="blurMedia"] :is(${sel.media})) { position: relative; overflow: hidden; }`,
      `[data-sf-action="blurMedia"] :is(${sel.media}) > * { visibility: hidden !important; }`,
      `[data-sf-action="blurMedia"] :is(${sel.media})::before { content: ""; position: absolute; inset: 0; z-index: 5; border-radius: inherit; background: var(--sf-cover-pattern), var(--sf-cover-bg); box-shadow: inset 0 0 0 1px var(--sf-cover-line); visibility: visible; }`,
      `[data-sf-action="blurMedia"] :is(${sel.media})::after { content: "ネタバレの可能性"; position: absolute; inset: 0; z-index: 6; display: flex; align-items: center; justify-content: center; padding-top: 44px; box-sizing: border-box; font: 700 13px/1.3 var(--sf-font); color: var(--sf-cover-fg); background: var(--sf-cover-mark) no-repeat center calc(50% - 12px) / 30px 30px; visibility: visible; pointer-events: auto; cursor: default; }`,
      `[data-sf-action="blurMedia"][data-sf-media="many"] :is(${sel.media})::after { content: ""; padding-top: 0; background-position: center; background-size: 24px 24px; }`,
    ].join('\n');
    if (dynStyle.textContent !== css) dynStyle.textContent = css;
  }

  // 遠隔の目印が 1 件も当たらず、同梱の目印なら当たるときは同梱に戻す（仕様 2.15 の安全策）
  function verifySelectors() {
    if (usingFallbackSelectors || config.selectors.article === SF.DEFAULT_CONFIG.selectors.article) return;
    if (document.querySelector(config.selectors.article)) return;
    if (!document.querySelector(SF.DEFAULT_CONFIG.selectors.article)) return;
    usingFallbackSelectors = true;
    console.warn('[spoiler-umbrella] 遠隔設定の目印が当たらないため、同梱の目印に戻します');
    loadState();
  }
  // 確かめるのは、開いたときと遠隔設定が届いたときだけ（投稿が描かれるのを少し待つ）
  let verifyTimer = null;
  function scheduleVerify() {
    clearTimeout(verifyTimer);
    verifyTimer = setTimeout(verifySelectors, 3000);
  }

  // ---------- 停止中・終了後の表示 ----------

  let stopBanner = null;
  function showStopBanner(stop) {
    if (!stop) {
      if (stopBanner) stopBanner.remove();
      stopBanner = null;
      return;
    }
    if (stopBanner || sessionStorage.getItem('sf-stop-dismissed') === stop.reason) return;
    stopBanner = el('div', 'sf-stop');
    stopBanner.setAttribute('role', 'status');
    stopBanner.appendChild(icon('umbrella'));
    const text = `${SF.CONFIG.APP_NAME}: ${SF.STOP_TEXT[stop.reason]}${stop.message ? ` ${stop.message}` : ''}`;
    stopBanner.appendChild(el('span', 'sf-msg', text));
    stopBanner.appendChild(
      button('閉じる', () => {
        sessionStorage.setItem('sf-stop-dismissed', stop.reason);
        stopBanner.remove();
        stopBanner = null;
      }, 'small')
    );
    html.appendChild(stopBanner);
  }

  // ---------- 更新の確認（X を表示している間だけ。仕様 2.15） ----------

  let checkTimer = null;
  function checkNow() {
    if (document.visibilityState === 'visible') send({ type: 'check' });
  }
  // タブが隠れているあいだは止める
  function scheduleChecks() {
    clearInterval(checkTimer);
    checkTimer = null;
    if (document.hidden) return;
    if (SF.stopState(config) && SF.stopState(config).reason === 'ended') return;
    checkTimer = setInterval(checkNow, config.checkSeconds * 1000);
  }
  document.addEventListener('visibilitychange', () => {
    scheduleChecks();
    checkNow();
    if (!document.hidden) {
      scheduleTheme();
      scheduleFlush();
    } else flushMetrics();
  });
  window.addEventListener('focus', checkNow);

  let reloadTimer = null;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const keys = STATE_KEYS.filter((k) => k in changes);
    if (!keys.length) return;
    // FF14 勢の記録は、FF14 の話題の投稿を見るたびに保存される。そのたびに全部の投稿を判定し直すと
    // タイムラインを流すあいだずっと重くなるので、差し替えるだけにする。
    // 自動で FF14 勢になる回数に届いた人が出たときだけ、判定し直す
    if (keys.length === 1 && keys[0] === 'authorStats' && ctx) {
      const next = changes.authorStats.newValue || {};
      const crossed = crossedAuthors(authorStats, next);
      authorStats = next;
      if (crossed.length) rejudgeSome(new Set(crossed), new Set());
      return;
    }
    // 続けて届いた変更は 1 回にまとめる。判定し直すかどうかは loadState が値を比べて決める
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(loadState, 200);
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'added') toastAdded(msg.result);
    // ポップアップが「このタブで隠した投稿」の数を聞く
    if (msg && msg.type === 'tabCount') {
      // 原因を探すための数（投稿の数・判定した数・本文を読めた数）。ポップアップに出す
      const arts = document.querySelectorAll(sel.article);
      let done = 0;
      let withText = 0;
      for (const a of arts) {
        if (a.dataset.sfDone) done++;
        if (a.querySelector(sel.text)) withText++;
      }
      // どの目印が画面にあるか（旧 X: data-testid、新 X: id の末尾や class）。文字や ID は送らない、数だけ
      const n = (q) => document.querySelectorAll(q).length;
      const hooks = `旧${n('[data-testid="tweet"]')}/${n('[data-testid="tweetText"]')} 新${n('[id$="-text"]')}/${n('.whitespace-pre-wrap')}/${n('[id$="-author"]')}/${n('[data-post-avatar]')}`;
      // 最近メニューから登録した人の投稿が、いくつ画面にあって、いくつ隠しているか（ID 自体は出さない）
      let reg = '';
      if (lastAuthorSet) {
        const mine = [...arts].filter((a) => a.dataset.sfH === lastAuthorSet || a.dataset.sfQh === lastAuthorSet);
        const st = ctx ? SF.authorStatus(lastAuthorSet, '', ctx) : null;
        reg = `登録${mine.length}/隠す${mine.filter((a) => a.dataset.sfAction === SF.ACTION.HIDE).length}/${st || '-'}`;
      }
      // 隠した投稿のうち、投稿を囲む枠が投稿（article）より大きく、中身が article の外にはみ出していそうな数
      let outside = 0;
      for (const a of arts) {
        if (a.dataset.sfAction !== SF.ACTION.HIDE) continue;
        const box = a.parentElement && a.parentElement.closest('[data-href], li, [data-testid="cellInnerDiv"]');
        if (box && box.getBoundingClientRect().height > a.getBoundingClientRect().height + 60) outside++;
      }
      sendResponse({ count: hiddenCount, level: ctx ? ctx.level : null, articles: arts.length, anyArticle: n('article'), done, withText, words: ctx ? ctx.spoilerWords.length : 0, hooks, reg, outside });
    }
  });

  // ---------- 判定と適用 ----------

  function textKey(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return 'noid:' + h;
  }

  function cleanup(article) {
    article.querySelectorAll(':scope > .sf-menu-btn, :scope > .sf-menu').forEach((n) => n.remove());
    article.querySelectorAll(BARS).forEach((n) => {
      if (n.closest(sel.article) === article) n.remove();
    });
    const out = barsOutside.get(article);
    if (out) {
      out.remove();
      barsOutside.delete(article);
    }
    delete article.dataset.sfAction;
    delete article.dataset.sfBar;
    delete article.dataset.sfMedia;
    delete article.dataset.sfHead;
    clearHighlight(article);
    article.querySelectorAll('[data-sf-conceal]').forEach((n) => delete n.dataset.sfConceal);
    article.querySelectorAll('[data-sf-headrow]').forEach((n) => delete n.dataset.sfHeadrow);
  }

  // 案内と帯（隠した投稿の案内・画像を隠した帯・開いた投稿の帯）
  const BARS = '.sf-ph, .sf-mediabar, .sf-revealbar';
  // 投稿の下に置き直した帯（投稿の中に置くと X の作りによってはボタンの行と重なったため）
  const barsOutside = new WeakMap();
  const ownOf = (article) => (n) => n.closest(sel.article) === article;

  // 帯を置く。投稿の操作の行（返信・いいねなど）が見つかれば、その行のすぐ下（同じ列の中）に置く。
  // 以前は投稿の末尾に足していたが、本物の X では帯が操作の行と同じ高さに重なることがあった（2026-12-20 報告）。
  // 置いたあとに 1 度だけ測り、操作の行と重なっているか、投稿からはみ出していれば、投稿のすぐ下（外）に置き直す
  // 投稿を開いたページでは、操作の行が横並びの箱や高さの決まった箱に入っていることがあり、行のすぐ後ろに足すと
  // 帯が見えなかった（2026-12-21 報告「開いた状態で 5 秒だけ見るを押すと帯が出ない」）。
  // そこで、名前の行と同じ列（カバーを置く列。開いたページでもカバーは見えている）の子のうち、操作の行を含むもののすぐ下に置く。
  // 列が見つからないときは、これまでどおり操作の行のすぐ後ろか、投稿の末尾
  function attachBar(article, bar, handle) {
    article.dataset.sfBar = '1';
    const group = [...article.querySelectorAll('[role="group"]')].find(ownOf(article));
    const hc = group ? headCol(article, handle) : null;
    let anchor = null;
    if (hc && hc.col !== article && hc.col.contains(group) && !hc.row.contains(group)) {
      anchor = group;
      while (anchor.parentElement !== hc.col) anchor = anchor.parentElement;
    } else if (group && group.parentElement && group.parentElement !== article) anchor = group;
    if (anchor && !anchor.closest('[data-sf-conceal]')) {
      bar.classList.add('sf-in-col');
      anchor.after(bar);
    } else {
      article.appendChild(bar);
    }
    requestAnimationFrame(() => fixBar(article, bar, group));
  }
  // 帯が、囲んでいる箱からはみ出して切れていないか（投稿の中の、はみ出しを隠す箱だけ見る）
  function clippedBar(article, bar, b) {
    for (let p = bar.parentElement; p && p !== article && article.contains(p); p = p.parentElement) {
      const r = p.getBoundingClientRect();
      if (b.bottom <= r.bottom + 1 && b.top >= r.top - 1 && b.right <= r.right + 1 && b.left >= r.left - 1) continue;
      const cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') return true;
    }
    return false;
  }
  function fixBar(article, bar, group) {
    if (!bar.isConnected || !article.isConnected) return;
    const b = bar.getBoundingClientRect();
    const a = article.getBoundingClientRect();
    const g = group && group.isConnected ? group.getBoundingClientRect() : null;
    const overlap = !!(g && g.height && b.top < g.bottom - 1 && b.bottom > g.top + 1);
    const outside = b.height > 0 && (b.bottom > a.bottom + 1 || b.top < a.top - 1);
    // 置いたのに大きさがない（見えない箱の中）・箱からはみ出して切れている。投稿そのものに大きさがないとき（まだ描かれていない）は見ない
    const unseen = (a.width > 0 && a.height > 0 && (!b.width || !b.height)) || clippedBar(article, bar, b);
    if (!overlap && !outside && !unseen) return;
    const parent = article.parentElement;
    if (!parent) return;
    bar.classList.remove('sf-in-col');
    bar.classList.add('sf-bar-out');
    article.after(bar);
    barsOutside.set(article, bar);
  }

  // 隠した投稿でも、だれの投稿かわかるように、アイコンと名前の行は残して、その下（本文・画像・引用・カード・操作の行）を消す
  // （2026-12-20 決定。名前にネタバレ語を入れている人の、その語は見える）。
  // 名前の行から親をたどり、本文などを含む列の直前まで上がった要素を「名前の行」とし、その後ろの兄弟に目印を付ける。
  // 見つからないとき（X の作りが変わったときなど）は false を返し、これまでどおり投稿をまるごと隠す
  const OUR_PARTS_RE = /(^|\s)sf-(ph|menu-btn|menu|mediabar|revealbar)(\s|$)/;
  // 名前の行の手がかり。いつもの目印（sel.user）がないとき（新しい X の詳細ページは、名前と @ が 2 行に分かれ、
  // タイムラインの目印が付いていないらしい。2026-12-20 報告）は、投稿者のページへのリンク（アイコンの中のものは除く）、アイコンの順に探す
  function findHead(article, handle) {
    const own = ownOf(article);
    // 引用された投稿の名前の行・リンク・アイコンは、手がかりにしない。投稿を開いたページでは外側の名前の行に目印がなく、
    // 引用の名前の行を「残す行」と取り違えて、引用の本文と画像がそのまま見えていた（2026-12-21 報告）
    const notBody = (n) => own(n) && !n.closest(sel.text) && !SF.inQuote(n, article);
    const user = [...article.querySelectorAll(sel.user)].find(notBody);
    if (user) return user;
    const AVATAR = '[data-post-avatar], [data-testid="Tweet-User-Avatar"]';
    if (handle) {
      const h = '/' + handle.toLowerCase();
      const link = [...article.querySelectorAll('a[href]')].find(
        (a) => notBody(a) && !a.closest(AVATAR) && (a.getAttribute('href') || '').toLowerCase() === h
      );
      if (link) return link;
    }
    return [...article.querySelectorAll(AVATAR)].find(notBody) || null;
  }
  // 名前の行（row）と、それを含む列（col。本文・画像・引用・操作の行が並ぶ）を探す。見つからなければ null
  function headCol(article, handle) {
    const own = ownOf(article);
    const user = findHead(article, handle);
    if (!user) return null;
    const body = [...article.querySelectorAll(`${sel.text}, ${sel.media}, [role="group"]`)].find(
      (n) => own(n) && !user.contains(n) && !n.contains(user)
    );
    if (!body) return null;
    let row = user;
    while (row.parentElement && row.parentElement !== article && !row.parentElement.contains(body)) row = row.parentElement;
    const col = row.parentElement;
    if (!col || !col.contains(body)) return null;
    return { row, col };
  }
  function concealBody(article, handle) {
    const hc = headCol(article, handle);
    // 名前の行が投稿のすぐ下にあるとき（詳細ページの先頭の投稿など）は、投稿の子のうち名前の行より後ろを消す
    if (!hc) return null;
    const { row, col } = hc;
    let after = false;
    let n = 0;
    for (const c of col.children) {
      if (c === row) after = true;
      else if (after && !OUR_PARTS_RE.test(c.className || '')) {
        if (c.dataset.sfConceal !== '1') c.dataset.sfConceal = '1';
        n++;
      }
    }
    if (!n) return null;
    if (row.dataset.sfHeadrow !== '1') row.dataset.sfHeadrow = '1';
    return row;
  }

  // カバーをかけた画像・動画（content.css の「傘のカバー」と同じ目印）
  const covered = (n) => !!n.closest('[data-sf-action="blurMedia"]') && !!n.closest(sel.media);
  // カバーの下の動画は再生させない（X が自動で再生しようとしても止める）
  document.addEventListener(
    'play',
    (ev) => {
      const v = ev.target;
      if (v instanceof HTMLMediaElement && covered(v)) v.pause();
    },
    true
  );


  // 1 件の投稿を判定して当てる。relaxLater: 判定し直しで隠していたものを出すことになったときは、
  // すぐには出さずに手が空いたときに回す（新しく隠すものは先に当てるので、ネタバレが一瞬見えることはない）
  const RANK = { show: 0, blurMedia: 1, hide: 2 };
  // 1 件の判定で思わぬエラーが出ても、ほかの投稿の判定は続け、その投稿は「隠す」側に倒す（仕様 2.23）
  let failCount = 0;
  function process(article, relaxLater) {
    try {
      processOne(article, relaxLater);
      refreshHighlight(article);
    } catch (e) {
      failSafe(article, e);
    }
  }

  // ---------- 開いた投稿で、隠すもとになった語に色を付ける（2026-12-20） ----------
  // 開く前のカバーには語を出さない。「5 秒だけ見る」「表示する」で開いたあとだけ、本文・引用・リンクのカードの中の
  // その語に色を付けて、「隠しすぎ」「この語は間違い」を決めやすくする。
  // X の要素は書き換えず、CSS のハイライト（CSS.highlights）で色だけ付ける。文字は変わらないので、読み上げも変わらない。
  // X が本文を描き直したら、付け直す（process のたびに、範囲が外れていないか確かめる）
  const HL = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function' ? new Highlight() : null;
  if (HL) CSS.highlights.set('sf-word', HL);
  const hlRanges = new WeakMap();
  function wordsFor(key) {
    const v = viewed.get(key);
    const res = (v && v.result) || revealedWhy.get(key);
    return res && Array.isArray(res.matched) ? res.matched.filter(Boolean) : [];
  }
  function clearHighlight(article) {
    const rs = hlRanges.get(article);
    if (!rs) return;
    for (const rg of rs) HL.delete(rg);
    hlRanges.delete(article);
  }
  // 表記をそろえた（SF.normalize）文字列の中で語を探し、元の文字の位置に戻して範囲を作る
  const UNIT_RE = /.[\uFF9E\uFF9F\u3099\u309A\p{M}]*/gsu;
  function highlightWords(article, words) {
    if (!HL) return 0;
    clearHighlight(article);
    // 外れた範囲（消えた投稿のもの）を片付ける
    for (const rg of [...HL]) if (!rg.startContainer.isConnected) HL.delete(rg);
    if (!words.length) return 0;
    const ranges = [];
    const boxes = [...article.querySelectorAll(`${sel.text}, ${sel.card}`)].filter(
      (n) => !(n.parentElement && n.parentElement.closest(`${sel.text}, ${sel.card}`) && article.contains(n.parentElement.closest(`${sel.text}, ${sel.card}`)))
    );
    for (const box of boxes) {
      let norm = '';
      const src = []; // norm の 1 文字ごとの、元の文字の場所 [node, start, end]
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement && node.parentElement.closest('.sf-ph, .sf-revealbar, .sf-mediabar, .sf-menu, .sf-menu-btn')) continue;
        // 濁点・半濁点（半角カナの ﾞ ﾟ など）は前の文字とひとまとめにして、表記をそろえる（ｳﾞ → ヴ）
        for (const m of node.data.matchAll(UNIT_RE)) {
          const n = SF.normalize(m[0]);
          for (const ch of n) {
            norm += ch;
            src.push([node, m.index, m.index + m[0].length]);
          }
        }
      }
      if (!norm) continue;
      for (const w of words) {
        const nw = SF.normalize(w);
        if (!nw) continue;
        for (let at = norm.indexOf(nw); at !== -1; at = norm.indexOf(nw, at + nw.length)) {
          const a = src[at];
          const b = src[at + nw.length - 1];
          if (!a || !b) break;
          const rg = document.createRange();
          rg.setStart(a[0], a[1]);
          rg.setEnd(b[0], b[2]);
          ranges.push(rg);
          HL.add(rg);
        }
      }
    }
    hlRanges.set(article, ranges);
    return ranges.length;
  }
  function refreshHighlight(article) {
    if (!HL) return;
    const key = article.dataset.sfKey;
    const open = key && (peeking.has(key) || revealed.has(key));
    const rs = hlRanges.get(article);
    if (!open) {
      if (rs) clearHighlight(article);
      return;
    }
    if (rs && rs.every((rg) => rg.startContainer.isConnected && rg.endContainer.isConnected && !rg.collapsed)) return;
    highlightWords(article, wordsFor(key));
  }
  function failSafe(article, err) {
    failCount++;
    if (failCount <= 3) console.warn('[spoiler-umbrella] 判定できなかった投稿を隠しました', err);
    try {
      cleanup(article);
      delete article.dataset.sfKey; // 次に中身が変わったら、もう一度判定する
      article.dataset.sfAction = SF.ACTION.HIDE;
      const ph = stopClicks(el('div', 'sf-ph'));
      ph.setAttribute('role', 'note');
      const body = el('div', 'sf-ph-body');
      body.appendChild(el('div', 'sf-ph-title', 'ネタバレの可能性があります'));
      body.appendChild(el('div', 'sf-ph-reason', '理由: うまく確かめられなかったため'));
      const actions = el('div', 'sf-ph-actions');
      actions.appendChild(
        button('表示する', () => {
          ph.remove();
          article.dataset.sfAction = SF.ACTION.SHOW;
        }, 'primary')
      );
      ph.append(body, actions);
      article.appendChild(ph);
    } catch (e) {
      // 案内も出せないときは、投稿の中身だけ隠す（data-sf-action="hide"）
    }
    article.dataset.sfDone = '1';
  }

  function processOne(article, relaxLater) {
    if (!ctx) return;
    const info = SF.extract(article, sel);
    const key = info.id || textKey(info.text);
    // 本文や画像があとから描かれることがあるので、中身が変わったら判定し直す
    const sig = textKey([info.text, info.hasMedia, info.handle, info.quotedHandle, info.quotedId].join('|'));
    if (article.dataset.sfKey === key && article.dataset.sfSig === sig && article.dataset.sfGen === String(gen)) return;
    // 同じ投稿の中身が変わったときの、前の判定（設定が変わったときは gen が変わり、控えも消えている）
    const before = info.id ? resultCache.get(info.id) : null;
    if (before && before.sig !== sig) resultCache.delete(info.id);

    if (peeking.has(key) || revealed.has(key)) {
      mark(article, key, sig, info);
      apply(article, { action: SF.ACTION.SHOW, stage: 'revealed' }, info, key);
      const marked = highlightWords(article, wordsFor(key));
      const bar = peeking.has(key) ? peekBar(article, key, marked) : knownBar(article, key, marked);
      if (bar) attachBar(article, bar, info.handle);
      return;
    }
    const t0 = performance.now();
    let result = SF.judge(info, ctx);
    const ms = performance.now() - t0;
    // 同じ投稿の判定は、中身が増えて強くなることはあっても、中身が消えて弱くなることはない。
    // X は隠した部分（リンクのカードなど）の中身を外すことがあり、そのたびに「出す」に戻すと、
    // 出す → X がカードを描く → 隠す → X がカードを外す…をくり返して、投稿がチカチカしていた。
    // 弱めるのは、設定が変わったとき（gen が変わる）と、FF14 勢の登録などで控えを消したときだけ
    if (before && before.sig !== sig && RANK[result.action] < RANK[before.action]) {
      result = { action: before.action, reason: before.reason, matched: before.matched, stage: 'kept', related: result.related };
    }
    // 当て方が今と同じなら、付け直さない（中身の印だけ新しくする）
    if (article.dataset.sfKey === key && article.dataset.sfGen === String(gen) && article.dataset.sfAction === result.action) {
      article.dataset.sfSig = sig;
      // X が中身を描き直したときは、新しい要素にも目印を付け直す（付けられなければまるごと隠す）
      if (article.dataset.sfHead && !concealBody(article, info.handle)) {
        // 名前の行が見つからなくなったら、まるごと隠し、案内は投稿の直下に移す（列の中にあると一緒に消えるため）
        delete article.dataset.sfHead;
        const ph = [...article.querySelectorAll('.sf-ph')].find(ownOf(article));
        if (ph && ph.parentElement !== article) {
          ph.classList.remove('sf-in-col');
          article.appendChild(ph);
        }
      }
      if (info.id) remember(info.id, Object.assign({}, before || {}, { action: result.action, reason: result.reason, matched: result.matched, sig, h: info.handle, qh: info.quotedHandle, qid: info.quotedId }));
      return;
    }
    if (info.id && result.stage !== 'cache' && result.stage !== 'off') {
      // 'kept' も控える（次に中身が変わったときも、強い方を保つ）
      remember(info.id, { action: result.action, reason: result.reason, matched: result.matched, sig, h: info.handle, qh: info.quotedHandle, qid: info.quotedId });
    }
    if (relaxLater && article.dataset.sfAction === SF.ACTION.HIDE && result.action !== SF.ACTION.HIDE) {
      relaxQueue.add(article);
      scheduleIdle();
      return;
    }
    if (result.stage !== 'off' && !counted.has(key)) {
      capSet(counted);
      counted.add(key);
      recordMetrics(result, ms);
    }
    if (result.related && info.handle && info.id && !relatedSent.has(info.id)) {
      capSet(relatedSent);
      relatedSent.add(info.id);
      queueRelated(info.handle, info.id);
    }
    mark(article, key, sig, info);
    apply(article, result, info, key);
  }

  // X は表示の部品を使い回すので、別の投稿になっていたら作り直す。判定し直しで探せるよう、投稿者と引用元を印にしておく
  function mark(article, key, sig, info) {
    cleanup(article);
    const d = article.dataset;
    d.sfKey = key;
    d.sfSig = sig;
    d.sfGen = String(gen);
    setOrDelete(d, 'sfH', info.handle);
    setOrDelete(d, 'sfQh', info.quotedHandle);
    setOrDelete(d, 'sfQid', info.quotedId);
  }
  function setOrDelete(d, k, v) {
    if (v) {
      if (d[k] !== v) d[k] = v;
    } else if (k in d) delete d[k];
  }

  // FF14 の話題の投稿は、2 秒ぶんまとめて背景に送る（1 件ごとにやりとりしない）
  let relatedQueue = [];
  let relatedTimer = null;
  function queueRelated(handle, id) {
    relatedQueue.push({ handle, id });
    if (!relatedTimer) {
      relatedTimer = setTimeout(() => {
        relatedTimer = null;
        const items = relatedQueue;
        relatedQueue = [];
        send({ type: 'relatedPosts', items });
      }, 2000);
    }
  }

  // このタブで隠した投稿の数（ポップアップに出す。ツールバーのアイコンには出さない）。
  // 数は増え続けてよいが、同じ投稿を二重に数えないための控えは一定の数で古いものから捨てる
  const hiddenKeys = new Set();
  let hiddenCount = 0;
  function countHidden(key, action) {
    if (action === SF.ACTION.SHOW) {
      if (!hiddenKeys.delete(key)) return;
      hiddenCount--;
    } else {
      if (hiddenKeys.has(key)) return;
      hiddenKeys.add(key);
      hiddenCount++;
      if (hiddenKeys.size > CACHE_MAX) hiddenKeys.delete(hiddenKeys.values().next().value);
    }
  }

  function apply(article, result, info, key) {
    article.dataset.sfAction = result.action;
    countHidden(key, result.action);
    if (result.action === SF.ACTION.HIDE) {
      const ph = placeholder(article, result, info, key);
      const row = concealBody(article, info.handle);
      if (row) {
        // 名前の行のすぐ下（同じ列の中）に置く
        article.dataset.sfHead = '1';
        article.dataset.sfBar = '1';
        if (row.parentElement === article) article.appendChild(ph);
        else {
          ph.classList.add('sf-in-col');
          row.after(ph);
        }
      } else article.appendChild(ph);
      rememberForLater(info, result);
    } else if (result.action === SF.ACTION.BLUR_MEDIA) {
      attachBar(article, mediaBar(article, result, info, key), info.handle);
      // 画像が並ぶ投稿・引用の中に画像がある投稿は、カバーに傘の印だけ出す（content.css。小さくて文字が収まらない）。動画は止めておく
      // 動画は外側と内側の 2 つが当たるので、いちばん外側だけ数える
      const media = [...article.querySelectorAll(sel.media)].filter((m) => !m.parentElement.closest(sel.media));
      if (media.length > 1 || media.some((m) => m.closest('[role="link"]') && article.contains(m.closest('[role="link"]')))) article.dataset.sfMedia = 'many';
      article.querySelectorAll('video').forEach((v) => v.pause());
    }
    if (ctx.level > 0 && result.stage !== 'off') {
      article.appendChild(menuButton(article, info, key, result));
    }
    article.dataset.sfDone = '1';
  }

  function rejudge(article) {
    article.dataset.sfGen = '';
    process(article);
  }

  function rejudgeKey(key) {
    document.querySelectorAll(sel.article).forEach((a) => {
      if (a.dataset.sfKey === key) rejudge(a);
    });
  }

  function reveal(article, key, result, info) {
    if (result) viewed.set(key, { result, info });
    revealed.add(key);
    if (result && result.matched && result.matched.length) revealedWhy.set(key, result);
    rejudge(article);
  }

  // 「5 秒だけ見る」: 時間がたったら元に戻す（仕様 2.16）
  function peek(article, key, result, info) {
    if (result) viewed.set(key, { result, info });
    peeking.set(key, Date.now() + PEEK_MS);
    rejudge(article);
    setTimeout(() => {
      if (!peeking.has(key)) return;
      peeking.delete(key);
      rejudgeKey(key);
    }, PEEK_MS);
  }

  // 色を付けた語があるときは、帯でそう伝える（語そのものは帯に書かない）
  const MARK_NOTE = '隠すもとになった語に色を付けています';
  // ボタンの名前のうしろに付ける札: 押した結果がだれに届くか
  const TAG = { me: '自分だけ', all: 'みんなに報告', log: '記録だけ' };
  // 「隠しすぎ（記録だけ）」を出すか。押してもこの端末に回数が残るだけなので、いったん出さない（2026-12-21）。
  // 戻すときは true にする。みんなの「見えた」で隠れた投稿の「隠しすぎ（みんなに報告）」は票を送るので、いつも出す
  const SHOW_RECORD_ONLY = false;
  // カーソルを合わせたときの説明: 押すと何が起きるか
  const TIP = {
    known: 'この投稿を隠した語では、この端末で今後隠しません。ほかの人には影響しません。設定ページで戻せます。',
    wrong: 'この投稿を隠した語を「ネタバレではない語」として、みんなのリストに報告します。報告がそろうと、みんなのリストから外れます。この端末では、すぐに使わなくなります。',
    overhide: 'この投稿は隠さなくてよかった、という記録です。この端末に回数が残るだけで、隠し方は変わりません。',
    overhideVote: 'この投稿は隠さなくてよい、とみんなのリストに報告します。報告がそろうと、ほかの人の画面でも隠れなくなります。',
    rehide: 'この投稿をもう一度隠します。',
  };
  function peekBar(article, key, marked) {
    const bar = stopClicks(el('div', 'sf-revealbar'));
    bar.setAttribute('role', 'status');
    const msg = el('span', 'sf-msg');
    const tick = () => {
      const left = Math.max(0, Math.ceil((peeking.get(key) - Date.now()) / 1000));
      msg.textContent = `あと ${left} 秒で隠します${marked ? `。${MARK_NOTE}` : ''}`;
      if (left > 0 && bar.isConnected !== false) setTimeout(tick, 250);
    };
    tick();
    bar.appendChild(icon('eyeOff'));
    bar.appendChild(msg);
    bar.appendChild(
      button('このまま表示', () => {
        peeking.delete(key);
        revealed.add(key);
        rejudgeKey(key);
      }, 'small')
    );
    bar.appendChild(
      button('いま隠す', () => {
        peeking.delete(key);
        rejudgeKey(key);
      }, 'small')
    );
    bar.append(...feedbackButtons(article, key, 'small'));
    return bar;
  }

  // 開いた投稿に「この語を外す（自分だけ）」を出す。押すとその語をこの端末でだけ使わない（サーバーには送らない）
  function knownBar(article, key, marked) {
    const why = revealedWhy.get(key);
    const fb = feedbackButtons(article, key, 'small');
    const v = viewed.get(key);
    // 報告を済ませた投稿と、見ていない投稿には出さない。報告のボタンがない理由（タグ・引用・画像の設定・手動）でも、
    // 見た投稿には理由と「隠す」を出す
    if (!why && !fb.length && (!v || feedbackDone.has(key))) return null;
    const reason = (why || (v && v.result) || {}).reason;
    const bar = stopClicks(el('div', 'sf-revealbar'));
    const cause = SF.REASON_CAUSE[reason];
    const note = marked ? `。${MARK_NOTE}` : '';
    bar.appendChild(el('span', 'sf-msg', (cause ? `${cause}、隠していました` : `${SF.REASON_LABEL[reason] || ''}で隠していました`) + note));
    if (why) {
      bar.appendChild(
        button('この語を外す', async () => {
          revealedWhy.delete(key);
          await send({ type: 'markKnown', words: why.matched });
          toast('この語を、この端末で外しました（設定ページで戻せます）');
        }, 'small', { tag: TAG.me, tip: TIP.known })
      );
    }
    bar.append(...fb);
    bar.appendChild(
      button('隠す', () => {
        revealed.delete(key);
        revealedWhy.delete(key);
        rejudgeKey(key);
      }, 'small', { tip: TIP.rehide })
    );
    return bar;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  // tag: だれに届くかの札（「自分だけ」「みんなに報告」「記録だけ」）。名前のうしろに小さく出す
  // tip: 押すと何が起きるかの説明。カーソルを合わせたときとキーボードで移ったときに、CSS だけで出す（読み上げにも渡す）
  function button(label, onClick, variant, { tag, tip } = {}) {
    const b = el('button', 'sf-btn' + (variant ? ' sf-' + variant : ''), label);
    b.type = 'button';
    if (tag) b.appendChild(el('span', 'sf-tag', `（${tag}）`));
    if (tip) {
      b.dataset.sfTip = tip;
      b.setAttribute('aria-description', tip);
    }
    b.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onClick(ev);
    });
    return b;
  }

  // 投稿のクリックで詳細ページに飛ばないようにする
  function stopClicks(node) {
    node.addEventListener('click', (ev) => {
      ev.stopPropagation();
    });
    return node;
  }

  // ---------- アイコン（Trusted Types の影響を受けないよう createElementNS で作る） ----------

  // 隠した投稿の案内に出す傘の印（ガラスのデザイン。2026-12-21）。ポップアップや設定の画面の印と同じ形
  const LOGO_DOME = 'M2.5 12.5a9.5 9.5 0 0 1 19 0q-2.4-1.9-4.75 0-2.4-1.9-4.75 0-2.4-1.9-4.75 0-2.4-1.9-4.75 0z';
  const LOGO_SHAFT = 'M12 12.5V19a2 2 0 0 0 4 0M12 1.8V3';
  const ICONS = {
    // 目に斜線
    eyeOff:
      'M12 6c3.8 0 7.1 2.2 8.9 5.5a1 1 0 0 1 0 1C20.3 13.6 19.5 14.6 18.6 15.4l-1.4-1.4c.7-.6 1.3-1.3 1.7-2-1.5-2.4-4-4-6.9-4-.7 0-1.4.1-2 .3L8.4 6.7C9.5 6.2 10.7 6 12 6zM3.7 2.3l18 18-1.4 1.4-3.3-3.3c-1.5.7-3.2 1.1-5 1.1-3.8 0-7.1-2.2-8.9-5.5a1 1 0 0 1 0-1c.8-1.4 1.9-2.7 3.2-3.7L2.3 3.7l1.4-1.4zm3.9 6.7c-.9.7-1.7 1.6-2.3 2.5 1.5 2.4 4 4 6.9 4 1.2 0 2.3-.3 3.4-.7l-1.7-1.7c-.5.2-1.1.4-1.7.4a3 3 0 0 1-3-3c0-.6.2-1.2.4-1.7L7.6 9z',
    // 傘（アイコンと同じ形）
    umbrella:
      'M11 1.5h2v1.6c4.9.5 8.6 4.3 9 8.9-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0-.6-.5-1.3-.7-2.2-.7V19a3 3 0 0 1-6 0v-.5h2v.5a1 1 0 0 0 2 0v-7.7c-.9 0-1.6.2-2.2.7-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0 .4-4.6 4.1-8.4 9-8.9V1.5z',
    // 旗
    flag: 'M5 2h2v1h11.5l-2.7 5 2.7 5H7v9H5V2zm2 3v6h8.1l-1.6-3 1.6-3H7z',
    // 人＋
    userPlus: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM2 20c0-3.3 3.6-6 8-6s8 2.7 8 6h-2c0-2-2.7-4-6-4s-6 2-6 4H2zm17-11V6h2v3h3v2h-3v3h-2v-3h-3V9h3z',
    // 人ー
    userMinus: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM2 20c0-3.3 3.6-6 8-6s8 2.7 8 6h-2c0-2-2.7-4-6-4s-6 2-6 4H2zm14-11h8v2h-8V9z',
    // 戻す
    undo: 'M7.8 7H14a6 6 0 1 1 0 12H6v-2h8a4 4 0 1 0 0-8H7.8l2.6 2.6L9 13 4 8l5-5 1.4 1.4L7.8 7z',
    // 画像
    image: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 2v9.6l4-4 4 4 3-3 5 5V6H4zm11 3.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z',
  };

  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', name === 'logo' ? LOGO_DOME : ICONS[name]);
    svg.appendChild(path);
    if (name === 'logo') {
      // 柄は線で描く（塗らない）。色は文字の色に合わせる
      const shaft = document.createElementNS(NS, 'path');
      shaft.setAttribute('d', LOGO_SHAFT);
      shaft.setAttribute('fill', 'none');
      shaft.setAttribute('stroke', 'currentColor');
      shaft.setAttribute('stroke-width', '1.8');
      shaft.setAttribute('stroke-linecap', 'round');
      svg.appendChild(shaft);
    }
    return svg;
  }

  // 「FF14 勢」が理由のとき、その理由になった投稿者（本人か引用元）
  function blamedAuthor(info) {
    if (SF.authorStatus(info.handle, info.displayName, ctx)) return info.handle;
    if (SF.authorStatus(info.quotedHandle, info.quotedDisplayName, ctx)) return info.quotedHandle;
    return null;
  }

  // FF14 勢が理由で隠れていたとき: その人を自分の対象からすぐ外し、共有には「間違い」を送る
  function notFF14Button(article, info, key, variant, onDone) {
    const handle = blamedAuthor(info);
    if (!handle) return null;
    return button(
      handle === info.handle ? 'FF14 勢から外す' : `@${handle} を FF14 勢から外す`,
      async () => {
        send({ type: 'reportOverhide' });
        if (onDone) onDone();
        else revealed.add(key);
        await send({ type: 'setAuthor', handle, isFF14: false });
        toast(`@${handle} を FF14 勢から外しました。報告ありがとうございます`);
      },
      variant,
      { tag: TAG.all, tip: `@${handle} を、この端末の FF14 勢からすぐに外します。みんなのリストにも「FF14 勢ではない」と報告します。` }
    );
  }

  function placeholder(article, result, info, key) {
    const ph = stopClicks(el('div', 'sf-ph'));
    ph.setAttribute('role', 'note');
    const ic = el('div', 'sf-ph-icon');
    ic.appendChild(icon('logo'));
    const body = el('div', 'sf-ph-body');
    body.appendChild(el('div', 'sf-ph-title', 'ネタバレの可能性があります'));
    // 理由に語そのものは書かない（仕様 2.8）
    body.appendChild(el('div', 'sf-ph-reason', `理由: ${SF.REASON_LABEL[result.reason] || ''}`));
    const actions = el('div', 'sf-ph-actions');
    // 見る前は「表示する」「5 秒だけ見る」だけ。5 秒見て隠し直したあとは、判断の報告も出したままにする
    actions.appendChild(button('表示する', () => reveal(article, key, result, info), 'primary'));
    actions.appendChild(button('5 秒だけ見る', () => peek(article, key, result, info)));
    actions.append(...feedbackButtons(article, key));
    ph.append(ic, body, actions);
    return ph;
  }

  // 見たあとに出すボタン: 「この語は間違い」「@… を FF14 勢から外す」「隠しすぎ」。
  // 語や人に何かをするボタンを先に、感想の「隠しすぎ」を最後に並べる。名前のうしろの札で、だれに届くかを言う
  function feedbackButtons(article, key, variant) {
    const v = viewed.get(key);
    if (!v || feedbackDone.has(key)) return [];
    const { result, info } = v;
    const done = () => {
      feedbackDone.add(key);
      peeking.delete(key);
      revealed.add(key);
      rejudgeKey(key);
    };
    const out = [];
    if (result.reason === SF.REASON.SPOILER && result.matched && result.matched.length) {
      out.push(
        button('この語は間違い', () => {
          if (!confirm('この投稿を隠した語を「間違い」として、みんなのリストに報告します。この端末では、すぐに使わなくなります。よろしいですか？')) return;
          send({ type: 'reportWrong', words: result.matched });
          done();
          toast('間違いとして報告しました。この端末では、この語を外しました');
        }, variant, { tag: TAG.all, tip: TIP.wrong })
      );
    }
    if (result.reason === SF.REASON.AUTHOR && info) {
      const b = notFF14Button(article, info, key, variant, done);
      if (b) out.push(b);
    }
    // みんなの「見えた」で隠れていた投稿なら、その投稿に「間違い」を 1 票送る（そろうと配布から外れる）。
    // それ以外は、この端末に回数を残すだけ
    const votes = result.reason === SF.REASON.REPORTED && info && info.id;
    if (!votes && !SHOW_RECORD_ONLY) return out;
    out.push(
      button('隠しすぎ', () => {
        send({ type: 'reportOverhide' });
        if (votes) send({ type: 'reportPostWrong', id: info.id });
        done();
        toast(votes ? '報告しました。報告がそろうと、ほかの人の画面でも隠れなくなります' : '隠しすぎとして記録しました');
      }, variant, votes ? { tag: TAG.all, tip: TIP.overhideVote } : { tag: TAG.log, tip: TIP.overhide })
    );
    return out;
  }

  function mediaBar(article, result, info, key) {
    const bar = stopClicks(el('div', 'sf-mediabar'));
    bar.appendChild(icon('image'));
    const cause = SF.REASON_CAUSE[result.reason];
    bar.appendChild(el('span', 'sf-msg', cause ? `${cause}、画像・動画を隠しています` : `画像・動画を隠しています（${SF.REASON_LABEL[result.reason] || ''}）`));
    if (result.reason === SF.REASON.AUTHOR) {
      const b = notFF14Button(article, info, key, 'small');
      if (b) bar.appendChild(b);
    }
    bar.appendChild(button('5 秒だけ見る', () => peek(article, key, result, info), 'small'));
    bar.appendChild(button('表示する', () => reveal(article, key, result, info), 'small'));
    return bar;
  }

  const menuOwner = new WeakMap(); // 開いているメニュー → それを開いた傘のボタン
  let menuOpen = false;
  function closeMenus(except) {
    menuOpen = false;
    document.querySelectorAll('.sf-menu').forEach((m) => {
      if (m !== except) {
        const b = menuOwner.get(m);
        if (b) b.setAttribute('aria-expanded', 'false');
        m.remove();
      }
    });
  }

  // 傘のボタンは、名前の行の右上、X の「…」（と、その左に並ぶ Grok などのボタン）のさらに左に置く
  // （2026-12-20 の決定。タイムラインも開いた投稿も同じ）。X のボタンの数や大きさは画面で変わるので、
  // マウスを乗せた・キーボードで選んだときに見出しの右端のボタンを測って決める。測れないときは CSS の右上のまま
  const HEAD_BTNS = 'button, [role="button"], [aria-haspopup]';
  const OUR_PARTS = '.sf-menu-btn, .sf-menu, .sf-ph, .sf-mediabar, .sf-revealbar';
  function placeMenuButton(article) {
    const b = article.querySelector(':scope > .sf-menu-btn');
    if (!b) return;
    const ar = article.getBoundingClientRect();
    const cands = [];
    for (const n of article.querySelectorAll(HEAD_BTNS)) {
      if (n.closest(OUR_PARTS) || n.closest('article') !== article) continue;
      const r = n.getBoundingClientRect();
      // 見出しの行（投稿の上から 70px まで）の、右端から 160px 以内にある X のボタン
      if (!r.width || r.top - ar.top > 70 || ar.right - r.right > 160) continue;
      cands.push(r);
    }
    if (!cands.length) {
      if (b.style.cssText) b.style.cssText = '';
      return;
    }
    cands.sort((x, y) => y.right - x.right);
    const cy = cands[0].top + cands[0].height / 2;
    let left = cands[0].left;
    // 右端のボタンと同じ高さで、すき間なく並ぶボタンはひとまとまりとして、その左に置く
    for (const r of cands.slice(1)) {
      if (r.right >= left - 16 && Math.abs(r.top + r.height / 2 - cy) < 14) left = Math.min(left, r.left);
    }
    b.style.cssText = `left:auto;bottom:auto;right:${Math.round(ar.right - left + 4)}px;top:${Math.round(cy - ar.top - 15)}px`;
  }
  const placedAt = new WeakMap();
  document.addEventListener(
    'pointerover',
    (ev) => {
      const a = ev.target instanceof Element && ev.target.closest('[data-sf-done]');
      const b = a && a.querySelector(':scope > .sf-menu-btn');
      if (!b) return;
      // 同じボタンは、投稿の中を動くたびに測らない（0.5 秒に 1 回まで）。
      // 判定し直しでボタンが作り直されたら、すぐ測る（前のボタンの控えを使うと、カーソルの下でボタンが動いていた）
      const now = performance.now();
      if (now - (placedAt.get(b) || -1e9) < 500) return;
      placedAt.set(b, now);
      placeMenuButton(a);
    },
    { passive: true }
  );
  document.addEventListener('focusin', (ev) => {
    const a = ev.target instanceof Element && ev.target.closest('[data-sf-done]');
    if (a) placeMenuButton(a);
  });

  // 投稿ごとの傘のボタン。どの投稿にも付くので、ひな形を複製するだけにし、押したときの処理は 1 か所で受ける
  const menuState = new WeakMap(); // ボタン → { article, info, key, result }
  let menuTemplate = null;
  function menuButton(article, info, key, result) {
    if (!menuTemplate) {
      menuTemplate = el('button', 'sf-menu-btn');
      menuTemplate.type = 'button';
      menuTemplate.title = SF.CONFIG.APP_NAME;
      menuTemplate.setAttribute('aria-label', `${SF.CONFIG.APP_NAME}のメニュー`);
      menuTemplate.setAttribute('aria-haspopup', 'menu');
      menuTemplate.setAttribute('aria-expanded', 'false');
      menuTemplate.appendChild(icon('umbrella'));
    }
    const b = menuTemplate.cloneNode(true);
    menuState.set(b, { article, info, key, result });
    return b;
  }
  // X の投稿を開く処理より先に受け取って止める
  document.addEventListener(
    'click',
    (ev) => {
      const b = ev.target instanceof Element && ev.target.closest('.sf-menu-btn');
      const st = b && menuState.get(b);
      if (!st) return;
      ev.preventDefault();
      ev.stopPropagation();
      const { article, info, key, result } = st;
      const open = b.getAttribute('aria-expanded') === 'true';
      closeMenus();
      if (open) return;
      const m = menu(article, info, key, result);
      menuOwner.set(m, b);
      // ページのいちばん上に置き、ボタンの上（上が狭いときは下）に出す
      m.style.visibility = 'hidden';
      html.appendChild(m);
      const r = b.getBoundingClientRect();
      const mh = m.offsetHeight;
      const mw = m.offsetWidth;
      const top = r.top - mh - 6 >= 70 ? r.top - mh - 6 : Math.min(r.bottom + 6, innerHeight - mh - 8);
      const left = Math.max(8, Math.min(r.left - 8, innerWidth - mw - 8));
      m.style.top = `${Math.max(8, top)}px`;
      m.style.left = `${left}px`;
      m.style.visibility = '';
      menuOpen = true;
      b.setAttribute('aria-expanded', 'true');
      const first = m.querySelector('button');
      if (first) first.focus({ preventScroll: true });
    },
    true
  );

  function menu(article, info, key, result) {
    const m = stopClicks(el('div', 'sf-menu'));
    m.setAttribute('role', 'menu');
    const head = el('div', 'sf-menu-head');
    head.append(icon('umbrella'), document.createTextNode(SF.CONFIG.APP_NAME));
    m.appendChild(head);
    const item = (iconName, label, fn, cls) => {
      const b = el('button', cls || null);
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.append(icon(iconName), document.createTextNode(label));
      b.addEventListener('click', (ev) => {
        ev.preventDefault();
        closeMenus();
        fn();
      });
      m.appendChild(b);
    };
    if (result.action !== SF.ACTION.HIDE) {
      item(
        'flag',
        'ネタバレが見えた（この投稿を隠す）',
        () => {
          revealed.delete(key);
          send({ type: 'hidePost', id: info.id });
          toast('この投稿を隠しました。ネタバレ語を選択して登録すると、ほかの人も守れます');
        },
        'sf-danger'
      );
    }
    if (info.handle) {
      // その人のいまの状態で出し分ける（2026-12-20 の決定。「登録」と「外す」が同時に出ていて分かりにくかった）
      //   自分で登録した人 → 「登録を取り消す」だけ
      //   自分で外した人 → 「外すのをやめる」だけ
      //   みんなの登録・自動判定で FF14 勢になっている人 → 「FF14 勢から外す」だけ
      //   FF14 勢ではない人 → 「FF14 勢に登録」だけ
      const h = info.handle;
      const manual = ctx.manualAuthors[h];
      const status = SF.authorStatus(h, info.displayName, ctx);
      if (manual === true) {
        item('undo', `@${h} の登録を取り消す`, () => {
          setAuthorNow(h, null);
          toast(`@${h} の登録を取り消しました`);
        });
      } else if (manual === false) {
        item('undo', `@${h} を外すのをやめる`, () => {
          setAuthorNow(h, null);
          toast(`@${h} を外すのをやめました`);
        });
      } else if (status) {
        item('userMinus', `@${h} を FF14 勢から外す`, () => {
          setAuthorNow(h, false);
          toast(`@${h} を FF14 勢から外しました。ネタバレ語を含む投稿は引き続き隠します`, {
            ms: 8000,
            actions: [['取り消す', () => {
              setAuthorNow(h, null);
              toast('取り消しました');
            }]],
          });
        });
      } else {
        item('userPlus', `@${h} を FF14 勢に登録`, () => {
          setAuthorNow(h, true);
          toast(`@${h} を FF14 勢に登録しました。この人の投稿を隠します`, {
            ms: 8000,
            actions: [['取り消す', () => {
              setAuthorNow(h, null);
              toast('取り消しました');
            }]],
          });
        });
      }
    }
    return m;
  }

  let lastAuthorSet = null; // 診断用: いちばん最近メニューから登録・外した人
  // FF14 勢の登録・取り消しを、保存を待たずにこの画面へすぐ反映する（保存とサーバーへの報告はそのあと）
  function setAuthorNow(handle, isFF14) {
    const m = Object.assign({}, ctx.manualAuthors);
    if (isFF14 === null) delete m[handle];
    else m[handle] = isFF14;
    ctx.manualAuthors = m;
    lastAuthorSet = handle;
    rejudgeSome(new Set([handle]), new Set());
    return send({ type: 'setAuthor', handle, isFF14 });
  }

  // メニューの外を押したら・Esc・スクロールで閉じる（画面に対する位置で出しているため）
  document.addEventListener('click', (ev) => {
    if (!(ev.target instanceof Element) || !ev.target.closest('.sf-menu, .sf-menu-btn')) closeMenus();
  });
  window.addEventListener(
    'scroll',
    () => {
      if (menuOpen) closeMenus();
    },
    { passive: true, capture: true }
  );
  window.addEventListener('resize', () => closeMenus(), { passive: true });

  // ---------- X のテーマ（背景色）に合わせる ----------
  // 3 秒ごとに見回るのはやめ、X が body / html の style・class を変えたときと、タブに戻ったときだけ見る。
  // 読み取り（getComputedStyle）は監視の中ではなく、次のフレームでまとめて行う

  function detectTheme() {
    const body = document.body;
    if (!body) return;
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(body).backgroundColor || '');
    let theme = 'light';
    if (m) {
      const [r, g, b] = [+m[1], +m[2], +m[3]];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum < 60) theme = b > r + 10 ? 'dim' : 'dark';
    }
    if (html.dataset.sfTheme !== theme) html.dataset.sfTheme = theme;
  }
  let themeFrame = 0;
  function scheduleTheme() {
    if (themeFrame) return;
    // 描画が終わったあとに読む（描画の前に読むと、見た目の計算をその場でやり直させてしまう）
    themeFrame = requestAnimationFrame(() =>
      setTimeout(() => {
        themeFrame = 0;
        detectTheme();
      }, 0)
    );
  }
  const themeObserver = new MutationObserver(scheduleTheme);
  function watchTheme() {
    themeObserver.observe(html, { attributes: true, attributeFilter: ['style', 'class'] });
    if (document.body) themeObserver.observe(document.body, { attributes: true, attributeFilter: ['style', 'class'] });
    scheduleTheme();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchTheme);
  else watchTheme(); // 入れた直後に開いているタブへ後から差し込まれたとき

  // ---------- 計測 ----------

  let metricsTimer = null;
  function recordMetrics(result, ms) {
    const d = metricsDelta || (metricsDelta = { judged: 0, totalMs: 0, maxMs: 0, stages: {}, actions: {} });
    d.judged += 1;
    d.totalMs += ms;
    d.maxMs = Math.max(d.maxMs, ms);
    d.stages[result.stage] = (d.stages[result.stage] || 0) + 1;
    d.actions[result.action] = (d.actions[result.action] || 0) + 1;
    // 10 秒ぶんまとめて送る（何もないときはタイマーも動かさない）
    if (!metricsTimer) metricsTimer = setTimeout(flushMetrics, 10000);
  }
  function flushMetrics() {
    clearTimeout(metricsTimer);
    metricsTimer = null;
    if (!metricsDelta) return;
    const delta = metricsDelta;
    metricsDelta = null;
    send({ type: 'metrics', delta });
  }

  // ---------- 監視と、まとめて判定する仕組み ----------
  // 監視（MutationObserver）は、届いた変化から判定する投稿を集め、まとめて 1 回で判定する（見た目の読み取りはしない）。
  // 1 回は 8ms まで。残りは次のフレームの描画の前に回す。
  // まだ判定していない投稿は content.css でぼかしてあるので、判定を待つあいだもネタバレは見えない。
  // タブが隠れているあいだは集めるだけで、戻ったときに判定する。
  // （次のフレームにまとめて回す形も試したが、X が投稿を足した処理と別に書き換えることになり、
  //   見た目の計算と配置のやり直しが 2 割ほど増えたので、その場で処理する形にした）

  const BUDGET_MS = 8;
  const pending = new Set(); // 判定する投稿
  const suggestPending = new Set(); // 判定する検索候補
  const idleQueue = new Set(); // 判定し直す投稿のうち、見えていないもの（手が空いたときに回す）
  const relaxQueue = new Set(); // 判定し直しで、隠していたものを出すことになった投稿
  let relevantSel = '';
  let flushFrame = 0;
  let postCost = 1; // 1 件の処理にかかる時間（ms・移動平均）
  let idleHandle = 0;

  function scheduleFlush() {
    if (flushFrame || document.hidden) return;
    // 持ち時間はこの処理を始めたときから数える（フレームの始まりの時刻を渡さない）。
    // フレームの始まりから数えると、X が重いフレーム（動画の再生中など）では始める前に 8ms を使い切っていて、
    // 1 件も判定せずに次のフレームへ回し続け、登録しても隠れないままになっていた（2026-12-20 の報告）
    flushFrame = requestAnimationFrame(() => flush());
  }
  // start: この処理を始めた時刻（監視から呼ぶときは、変化を集めた時間も 8ms に含める）
  function flush(start) {
    if (flushFrame) {
      cancelAnimationFrame(flushFrame);
      flushFrame = 0;
    }
    if (!ctx) return;
    if (typeof start !== 'number') start = performance.now();
    updatePage();
    for (const n of suggestPending) {
      suggestPending.delete(n);
      if (n.isConnected) judgeSuggest(n);
    }
    // 次の 1 件で 8ms を超えそうなら、残りは次のフレームに回す（1 件にかかる時間は、これまでの平均の 2 倍で見積もる）
    // どんなに重くても、1 回に少なくとも 1 件は判定する（先へ進まないまま回り続けないように）
    let done = 0;
    for (const a of pending) {
      const t = performance.now();
      if (done > 0 && t - start + Math.max(postCost * 2, 0.5) > BUDGET_MS) break;
      done++;
      pending.delete(a);
      if (a.isConnected) {
        process(a);
        postCost = postCost * 0.9 + (performance.now() - t) * 0.1;
      }
    }
    if (pending.size || suggestPending.size) scheduleFlush();
  }

  const ric = globalThis.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 1000 }) : (fn) => setTimeout(() => fn({ timeRemaining: () => BUDGET_MS }), 50);
  function scheduleIdle() {
    if (idleHandle) return;
    idleHandle = ric(idle);
  }
  function idle(deadline) {
    idleHandle = 0;
    if (!ctx) return;
    if (document.hidden) {
      // 隠れているあいだは何もしない。戻ったら続きをする
      document.addEventListener('visibilitychange', scheduleIdle, { once: true });
      return;
    }
    const start = performance.now();
    const left = () => performance.now() - start < BUDGET_MS && (deadline.didTimeout || deadline.timeRemaining() > 1);
    for (const a of idleQueue) {
      if (!left()) break;
      idleQueue.delete(a);
      if (a.isConnected) process(a, true);
    }
    for (const a of relaxQueue) {
      if (!left()) break;
      relaxQueue.delete(a);
      if (a.isConnected) {
        a.dataset.sfGen = '';
        process(a);
      }
    }
    if (idleQueue.size || relaxQueue.size) scheduleIdle();
  }

  // 全部の投稿を判定し直す（語の一覧・レベルが変わったとき）。
  // 最初の読み込みは上から順に。2 回目からは見えている投稿を先にし、残りは手が空いたときに回す
  function rejudgeAll(first) {
    const all = document.querySelectorAll(sel.article);
    if (first) {
      all.forEach((a) => pending.add(a));
      scheduleSuggestAll();
      scheduleFlush();
      return;
    }
    scheduleSuggestAll();
    requestAnimationFrame(() => {
      const vh = innerHeight;
      // 見えている投稿を探す（ここで 1 回だけ位置を読む。監視の中では読まない）
      for (const a of all) {
        if (!a.isConnected) continue;
        const r = a.getBoundingClientRect();
        if (r.bottom > -vh && r.top < vh * 2) process(a, true);
        else idleQueue.add(a);
      }
      scheduleIdle();
    });
  }

  // 一部の投稿者・投稿だけ判定し直す（FF14 勢に入った・外れた、「ネタバレが見えた」を付けた・外した）
  function rejudgeSome(handles, ids) {
    for (const [id, e] of resultCache) {
      if ((e.h && handles.has(e.h)) || (e.qh && handles.has(e.qh)) || ids.has(id) || (e.qid && ids.has(e.qid))) resultCache.delete(id);
    }
    const q = [];
    const v = (x) => JSON.stringify(String(x)); // 属性の値を CSS の文字列として書く
    for (const h of handles) q.push(`[data-sf-h=${v(h)}]`, `[data-sf-qh=${v(h)}]`);
    for (const id of ids) q.push(`[data-sf-key=${v(id)}]`, `[data-sf-qid=${v(id)}]`);
    if (!q.length) return;
    document.querySelectorAll(q.join(', ')).forEach((a) => {
      a.dataset.sfGen = '';
      pending.add(a);
    });
    scheduleFlush();
  }

  function scheduleSuggestAll() {
    if (!sel.suggest) return;
    document.querySelectorAll(sel.suggest).forEach((n) => suggestPending.add(n));
  }

  // 自分で足した部品（案内・帯・メニュー・通知など）。ここが変わっても判定し直さない
  const OWN = '.sf-ph, .sf-mediabar, .sf-revealbar, .sf-menu-btn, .sf-menu, .sf-sel-icon, .sf-pop, .sf-toast, .sf-stop, .sf-compose, style[data-sf]';
  const isOwn = (n) => n.nodeType === 1 && n.matches(OWN);
  // node から article までのあいだ（article は含めない）に selector に当たる要素があるか。上の方までは見にいかない
  function within(node, article, selector) {
    for (let n = node; n && n !== article; n = n.parentElement) if (n.matches(selector)) return true;
    return false;
  }
  let hiddenDirty = false;
  const observer = new MutationObserver((records) => {
    if (!ctx) return;
    // 隠れているあいだは何も見ない。戻ったときにまとめて確かめる
    if (document.hidden) {
      hiddenDirty = true;
      return;
    }
    const start = performance.now();
    let any = false;
    const both = sel.suggest ? `${sel.article}, ${sel.suggest}` : sel.article;
    for (const r of records) {
      const t = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (!t) continue;
      if (r.type === 'characterData') {
        // 文字だけの変化は、本文・投稿者・カードの中か、検索候補のときだけ（経過時間・いいねの数・「5 秒だけ見る」の数字は飛ばす）
        if (t.closest('time')) continue;
        const a = t.closest(sel.article);
        if (a) {
          if (!a.dataset.sfDone || within(t, a, relevantSel)) {
            pending.add(a);
            any = true;
          }
          continue;
        }
        const sg = sel.suggest && t.closest(sel.suggest);
        if (sg) {
          suggestPending.add(sg);
          any = true;
        }
        continue;
      }
      if (t.closest(OWN)) continue;
      if ([...r.addedNodes, ...r.removedNodes].every((n) => (n.nodeType !== 1 ? n.nodeType !== 3 : isOwn(n)))) continue;
      const a = t.closest(sel.article);
      if (a) {
        // 判定済みの投稿の中の変化は、本文・投稿者・画像・カードに関わるときだけ（経過時間やいいねの数は飛ばす）
        if (!a.dataset.sfDone || within(t, a, relevantSel) || [...r.addedNodes].some((n) => n.nodeType === 1 && (n.matches(relevantSel) || n.querySelector(relevantSel)))) {
          pending.add(a);
          any = true;
        }
        continue;
      }
      const sg = sel.suggest && t.closest(sel.suggest);
      if (sg) {
        suggestPending.add(sg);
        any = true;
      }
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1 || isOwn(n)) continue;
        if (n.matches(sel.article)) pending.add(n);
        else if (sel.suggest && n.matches(sel.suggest)) suggestPending.add(n);
        else if (n.firstElementChild) {
          for (const x of n.querySelectorAll(both)) (x.matches(sel.article) ? pending : suggestPending).add(x);
        }
        any = true;
      }
    }
    // その場で処理する（X が投稿を足したのと同じ流れの中で書き換えるので、描き直しが 1 回で済み、
    // X が投稿の高さを測るのにも間に合う）。8ms を超えるぶんだけ次のフレームに回す。隠れているあいだは控えるだけ
    if (any) flush(start);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !hiddenDirty || !ctx) return;
    hiddenDirty = false;
    // 隠れているあいだに変わったかもしれないので、いまある投稿を確かめる（中身が同じなら判定はしない）
    document.querySelectorAll(sel.article).forEach((a) => pending.add(a));
    scheduleSuggestAll();
    scheduleFlush();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  // ぼかした画像のクリックで拡大表示が開かないようにする
  document.addEventListener(
    'click',
    (ev) => {
      const t = ev.target;
      if (!(t instanceof Element)) return;
      const article = t.closest('[data-sf-action="blurMedia"]');
      if (article && t.closest(sel.media)) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    },
    true
  );

  // ---------- 文字を選択して登録（仕様 2.4 の 1） ----------

  let selIcon = null;

  function closeSelection() {
    if (selIcon) selIcon.remove();
    selIcon = null;
  }

  function selectedText() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const text = sel.toString().trim();
    const len = [...SF.normalize(text)].length;
    if (len < SF.MIN_USER_WORD_LENGTH || len > SF.MAX_WORD_LENGTH) return null;
    const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    if (!node || node.closest('.sf-menu, .sf-ph, .sf-toast, input, textarea, [contenteditable="true"]')) return null;
    return { text, rect: sel.getRangeAt(0).getBoundingClientRect() };
  }

  document.addEventListener('mouseup', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('.sf-sel-icon, .sf-toast')) return;
    setTimeout(() => {
      closeSelection();
      // フィルターがオフのクリア済みの人も登録できるよう、レベルに関係なく出す
      if (!ctx) return;
      const s = selectedText();
      if (!s) return;
      // 選んだ文字のすぐ上に出す。1 クリックで確定語として追加（仕様 2.16）
      selIcon = el('button', 'sf-sel-icon');
      selIcon.type = 'button';
      selIcon.setAttribute('aria-label', `「${s.text}」をネタバレに追加`);
      selIcon.append(icon('umbrella'), document.createTextNode('ネタバレに追加'));
      selIcon.addEventListener('mousedown', (e) => e.preventDefault()); // 選択を消さない
      selIcon.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeSelection();
        window.getSelection().removeAllRanges();
        const r = await send({ type: 'addWordHeld', value: s.text, kind: 'spoiler' });
        toastAdded(r);
      });
      document.body.appendChild(selIcon);
      placeAbove(selIcon, s.rect);
    }, 0);
  });

  // 選択範囲の上（入らなければ下）に出す。画面の左右からはみ出さないようにする
  function placeAbove(node, rect) {
    const w = node.offsetWidth || 140;
    const h = node.offsetHeight || 32;
    const maxLeft = document.documentElement.clientWidth - w - 8;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - w / 2, maxLeft));
    const top = rect.top - h - 8 < 60 ? rect.bottom + 8 : rect.top - h - 8;
    node.style.left = `${window.scrollX + left}px`;
    node.style.top = `${window.scrollY + top}px`;
  }

  document.addEventListener('scroll', closeSelection, { passive: true, capture: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSelection();
      closeMenus();
    }
  });

  // ---------- 通知 ----------

  function countText(r) {
    if (!r || typeof r.reporters !== 'number') return '';
    return `（みんなからの報告: ${r.reporters} 件${r.published ? '・全員に配布中' : ''}）`;
  }

  // 利用者が登録するのは「ネタバレ語」だけ。種類の切り替えはしない（2026-12-20 決定。関連語は運営のリストだけ）
  const KIND_LABEL = { spoiler: 'ネタバレ語', related: 'FF14の話題の語' };

  function toastAdded(r) {
    if (!r) return toast('登録できませんでした（拡張機能を再読み込みしてください）');
    if (!r.ok) {
      const msg = { too_short: '3 文字以上を選んでください', too_long: '長すぎます' }[r.error] || '登録できませんでした';
      return toast(msg);
    }
    if (r.error === 'rate_limited') return toast('今日の送信上限に達したため、この端末だけに登録しました');
    if (r.held) return toastHeld(r.word, r.kind, r.holdMs);
    if (r.queued) return toast('ネタバレ語に追加しました（サーバーにはあとで送ります）' + notHiddenNote('spoiler'));
    toast('ネタバレ語に追加しました' + countText(r) + notHiddenNote('spoiler'));
  }

  // 追加の直後 8 秒は、手元で取り消しができる（送信は 8 秒後。仕様 2.16）
  // 登録しても、いまの強さではこの画面で隠れないときは、そう書き添える（「登録したのに隠れない」と迷わないように）
  function notHiddenNote(kind) {
    if (stopped) return '（いまは停止中なので隠しません）';
    if (!ctx || ctx.level <= 0) return '（いまはオフなので、この画面では隠しません）';
    if (kind === 'related' && ctx.level < 2) return '（FF14の話題の語は強さ 2 から隠します）';
    return '';
  }
  function toastHeld(word, kind, ms) {
    toast(`「${word}」を${KIND_LABEL[kind]}に追加しました${notHiddenNote(kind)}`, {
      ms: ms || 8000,
      actions: [
        ['取り消す', async () => {
          await send({ type: 'changeHeld', value: word, kind: null });
          toast(`「${word}」の追加を取り消しました`);
        }],
      ],
    });
  }

  let toastTimer = null;
  function toast(text, { ms = 4000, actions = [] } = {}) {
    let t = document.querySelector('.sf-toast');
    if (!t) {
      t = el('div', 'sf-toast');
      t.setAttribute('role', 'status');
      document.documentElement.appendChild(t);
    }
    t.textContent = '';
    t.appendChild(el('span', 'sf-msg', text));
    for (const [label, fn] of actions) {
      t.appendChild(button(label, () => {
        clearTimeout(toastTimer);
        t.remove();
        fn();
      }, 'small'));
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), ms);
  }

  // ---------- 検索欄の候補（仕様 2.16） ----------

  function judgeSuggest(node) {
    const raw = node.textContent || '';
    const sig = textKey(raw) + ':' + gen;
    if (node.dataset.sfSig === sig) return;
    node.dataset.sfSig = sig;
    const m = /@([A-Za-z0-9_]{1,15})/.exec(raw);
    const info = { id: null, quotedId: null, text: SF.normalize(raw), handle: m ? m[1].toLowerCase() : null, displayName: '', hasMedia: false };
    const result = ctx.level > 0 ? SF.judge(info, ctx) : { action: SF.ACTION.SHOW };
    if (result.action === SF.ACTION.HIDE) node.dataset.sfSuggest = 'hide';
    else delete node.dataset.sfSuggest;
  }

  // ---------- 便利機能（仕様 2.21） ----------

  // いまのページの種類。X は画面を切り替えても読み込み直さないので、DOM が変わるたびに見る
  let lastPath = null;
  let followingDone = false;
  function updatePage() {
    const path = location.pathname;
    if (path !== lastPath) {
      lastPath = path;
      followingDone = false;
      followingTries = 0;
      // フォロー・フォロワーの一覧は「おすすめユーザー」と同じ部品なので、そこでは隠さない
      const list = /^\/[^/]+\/(followers|following|verified_followers|followers_you_follow|creator-subscriptions)/.test(path) || path.startsWith('/i/connect_people');
      html.classList.toggle('sf-reco-page', !list);
    }
    openFollowing();
  }

  // 1. ホームを「フォロー中」で開く。ホームに来るたびに一度だけ切り替える（そのあと自分で「おすすめ」を押したら従う）
  // タブを探すのはページ全体を見る重い処理なので、1 秒に 1 回まで、ホームに来てから 20 回まで
  let followingTries = 0;
  let followingAt = 0;
  let followingTimer = 0;
  function retryFollowing(ms) {
    if (followingTimer) return;
    followingTimer = setTimeout(() => {
      followingTimer = 0;
      openFollowing();
    }, ms);
  }
  function openFollowing() {
    if (followingDone || !ctx || ctx.level < 1 || !features.following || lastPath !== '/home' || !sel.homeTabs) return;
    const now = performance.now();
    if (followingTries >= 20) return;
    if (now - followingAt < 1000) return retryFollowing(1000 - (now - followingAt));
    followingTries++;
    followingAt = now;
    const tabs = document.querySelectorAll(sel.homeTabs);
    const tab = [...tabs].find((t) => /^(フォロー中|Following)$/.test((t.textContent || '').trim()));
    // タブがまだ描かれていないときは、ページが静かになっても 1 秒後にもう一度見る
    if (!tab) return retryFollowing(1000);
    followingDone = true;
    if (tab.getAttribute('aria-selected') !== 'true') tab.click();
  }

  // 2. 投稿する前のネタバレ警告。送るのを止めたり、勝手に書き換えたりはしない
  let composeTimer = null;
  document.addEventListener(
    'input',
    (ev) => {
      const box = ev.target instanceof Element && sel.compose ? ev.target.closest(sel.compose) : null;
      if (!box) return;
      clearTimeout(composeTimer);
      composeTimer = setTimeout(() => checkCompose(box), 350);
    },
    true
  );
  function composeNotice(box) {
    const host = box.closest('[data-testid$="_label"]') || box.parentElement;
    let n = host.nextElementSibling;
    if (n && n.classList.contains('sf-compose')) return n;
    n = stopClicks(el('div', 'sf-compose'));
    n.setAttribute('role', 'status');
    host.insertAdjacentElement('afterend', n);
    return n;
  }
  function checkCompose(box) {
    const old = (() => {
      const host = box.closest('[data-testid$="_label"]') || box.parentElement;
      const n = host && host.nextElementSibling;
      return n && n.classList.contains('sf-compose') ? n : null;
    })();
    const text = SF.normalize(box.innerText || '');
    let hit = null;
    if (ctx && !stopped && features.compose && text && SF.findWords(text, SF.CARE_TAGS).length === 0) {
      if (SF.findWords(text, ctx.spoilerWords, ctx.ignoredWords).length) hit = 'ネタバレとして登録された語';
      else if (SF.findWords(text, ctx.relatedWords, ctx.ignoredWords).length) hit = 'FF14の話題の語';
    }
    if (!hit || box.dataset.sfComposeOk === text) {
      if (old) old.remove();
      return;
    }
    const n = composeNotice(box);
    n.textContent = '';
    n.appendChild(el('span', 'sf-msg', `ネタバレになりそうな語（${hit}）が入っています。後から追う人のために「#ネタバレ注意」を付けますか？`));
    n.appendChild(button('#ネタバレ注意 を付ける', () => {
      box.focus();
      const r = document.createRange();
      r.selectNodeContents(box);
      r.collapse(false);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.execCommand('insertText', false, ' #ネタバレ注意');
      n.remove();
    }, 'primary'));
    n.appendChild(button('このままでいい', () => {
      box.dataset.sfComposeOk = text;
      n.remove();
    }, 'small'));
  }

  // 4. クリアしたら読むリスト。隠した投稿の ID と投稿者だけを手元に控える（サーバーには送らない）
  const laterQueue = new Map();
  let laterTimer = null;
  function rememberForLater(info, result) {
    if (!features.readLater || !info.id || !info.handle || result.reason === SF.REASON.MANUAL) return;
    if (laterQueue.has(info.id)) return;
    laterQueue.set(info.id, { id: info.id, h: info.handle, r: result.reason });
    clearTimeout(laterTimer);
    laterTimer = setTimeout(() => {
      const items = [...laterQueue.values()];
      laterQueue.clear();
      send({ type: 'readLater', items });
    }, 1000);
  }

  // 初めて X を開いたときに一度だけ「守っています」と伝える（何も隠れないと動いているか分からないため。仕様 2.20）
  const FRIENDLY = { 1: 'ゆるめ', 3: 'ふつう', 5: 'がっちり' };
  async function introOnce() {
    try {
      const { introSeen } = await chrome.storage.local.get('introSeen');
      if (introSeen || !ctx || ctx.level <= 0) return;
      await chrome.storage.local.set({ introSeen: Date.now() });
      const name = FRIENDLY[ctx.level] || `レベル ${ctx.level}`;
      toast(`${SF.CONFIG.APP_NAME}が守っています（${name}）。ネタバレかもしれない投稿は「ネタバレの可能性があります」とたたんで表示します。`, {
        ms: 12000,
        actions: [
          ['強さを変える', () => send({ type: 'openOptions' })],
          ['わかった', () => {}],
        ],
      });
    } catch (e) {
      // 拡張機能を更新した直後などは何もしない
    }
  }

  loadState().then(() => setTimeout(introOnce, 1500));
  checkNow();
})();
