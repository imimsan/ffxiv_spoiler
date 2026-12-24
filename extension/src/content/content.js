// X の画面に判定結果を当てる（仕様 2.3 / 2.4 / 2.6 / 2.8 / 2.15 / 5.5）。
(function () {
  const SF = globalThis.SF;
  const html = document.documentElement;
  // 部品を作る道具（dom.js）と、置き場所を決める道具（layout.js）
  const { el, button, stopClicks, icon } = SF.dom;
  const D = SF.dom;
  const L = SF.layout;

  // このファイルの見張りは、交代するときにまとめて外せるようにする（更新のとき、開いているタブに新しい版が入る）
  const life = new AbortController();
  const listen = (target, type, fn, opt) =>
    target.addEventListener(type, fn, Object.assign({ signal: life.signal }, typeof opt === 'object' ? opt : { capture: !!opt }));
  // 拡張機能とつながっているか。更新・停止・削除のあとも、開いたままのタブのスクリプトは動き続けるが、新しい登録も設定も届かない
  const alive = () => !!(chrome.runtime && chrome.runtime.id);
  // 前の版が残っていれば、片付けて終わってもらう（下の retire）。同じ版がもう動いているとき（開きかけのタブに、背景からの差し込みと
  // manifest の両方が来ることがある）は、二重に隠さないよう、こちらは始めない
  const hello = new CustomEvent('sf-takeover', { cancelable: true });
  document.dispatchEvent(hello);
  if (hello.defaultPrevented) return;
  // 0.2.x は合図を知らず、外からも止められない。混ざって動くと、こちらのカバーをあとからはがされるので、始めない。
  // （傘を閉じていたタブには sf-on が付いていないので、足した style の有無でも見分ける）
  // 傘がひらいているあいだは、読み込み直してもらうよう、画面の上で知らせる
  if (html.classList.contains('sf-on') || document.querySelector('style[data-sf="dynamic"]')) {
    const { stale } = SF.TEXT;
    const tell = async () => {
      const s = await chrome.storage.local.get(['settings', 'remoteConfig']).catch(() => null);
      if (!s || document.querySelector('.sf-stop') || SF.umbrellaState(s.settings || {}, SF.sanitizeConfig(s.remoteConfig && s.remoteConfig.body)) !== 'on') return;
      const bar = el('div', 'sf-stop');
      bar.setAttribute('role', 'alert');
      bar.append(icon('umbrella'), el('span', 'sf-msg', stale.msg(SF.CONFIG.APP_NAME)), button(stale.reload, () => location.reload(), 'small'), button(stale.later, () => bar.remove(), 'small'));
      html.appendChild(bar);
    };
    chrome.storage.onChanged.addListener((c, area) => area === 'local' && c.settings && tell());
    tell();
    return;
  }

  // 読み込み直後から安全側: 設定を読むまで、投稿は見えないようにしておく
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
  const localHidden = new Set(); // 「ネタバレが見えた」を押した投稿（この画面の分。ID が読めない広告なども入る）
  const peeking = new Map(); // 「5 秒だけ見る」中の投稿 → 戻す時刻
  const unread = new Map(); // 拡大表示で、投稿の文がまだ画面にないうちに画像を開いた投稿 → 案内で見た理由
  const askedAgain = new Map(); // 開いたあとに隠し直した投稿 → 回数（grew）
  const PEEK_MS = 5000;
  const counted = new Set(); // 計測で数えた投稿（同じ投稿の再描画を二重に数えない）
  const relatedSent = new Set();
  // 増え続けないよう、大きくなったら空にする（数え直しが少し起きるだけ）
  const capSet = (set) => {
    if (set.size > CACHE_MAX) set.clear();
  };
  let metricsDelta = null;

  // 自分で足した部品（案内・帯・メニュー・通知など）。ここが変わっても判定し直さない
  const OWN = '.sf-ph, .sf-mediabar, .sf-revealbar, .sf-mcover, .sf-menu-btn, .sf-menu, .sf-sel-icon, .sf-pop, .sf-toast, .sf-stop, .sf-compose, .sf-stray, style[data-sf]';

  // 投稿の外（タブの題名・通知・ニュース・記事・画像の一覧と拡大表示）の見張り
  const guard = SF.makeGuard({
    ctx: () => ctx,
    sel: () => sel,
    own: OWN,
    isOpen: (id) => revealed.has(id) || peeking.has(id),
    resultOf: (id) => resultCache.get(id),
    fresh: (a) => !!a.dataset.sfDone && a.dataset.sfGen === String(gen), // いまの設定と中身で判定してあるか
    reveal: (id, why) => {
      openedOutside(id, why);
      revealed.add(id);
      keepWhy(id);
      rejudgeKey(id);
    },
    peek: (id, why) => {
      openedOutside(id, why);
      peekFor(id);
      rejudgeKey(id);
    },
  });

  // ---------- 拡張機能とのやりとり ----------

  function send(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch (e) {
      return Promise.resolve(null); // 拡張機能が更新・再読み込みされた（下の orphanTimer が案内する）
    }
  }
  // つながっていない画面では、押しても何も残らない。できたとは言わずに、読み込み直してもらう
  const lost = (text) => toast(text, { ms: 8000, actions: [[T.stale.reload, () => location.reload()]] });
  const online = (fn) => () => (alive() ? fn() : lost(T.stale.notSaved));

  const STATE_KEYS = ['settings', 'shared', 'myWords', 'ignoredWords', 'manualAuthors', 'manualHidden', 'authorStats', 'remoteConfig', 'knownWords', 'endedSeen', 'trustedAuthors'];

  // FF14 の話題を投稿した回数（投稿者ごと）。背景が保存するたびに変わるので、読み込み直さずに差し替える
  let authorStats = {};

  // 判定に効く値をまとめた文字列。変わったときだけ全部の投稿を判定し直す
  let fullSig = null;
  let lastSelectors = null;

  const KEEP_VANISHED_MS = 24 * 60 * 60 * 1000; // みんなのリストから消えた語を隠し続ける長さ。shared-list.js と同じ（あちらは背景だけで読む）

  // 保存した設定が読めないと、判定が始まらず、投稿がずっと消えたままになる（判定前の投稿は描かないため）。
  // 読めない・返事がない・中身が壊れているときは、同梱の初期値（ふつうの強さと初期リスト）で動かして、あとで読み直す
  const LOAD_TIMEOUT_MS = 4000;
  const LOAD_RETRY_MS = 5000;
  let loadRetry = null;
  let loaded = false; // 1 度でも最後まで読み込めたか
  async function loadState() {
    clearTimeout(loadRetry);
    let timer;
    let saved = null;
    try {
      const late = new Promise((_, no) => {
        timer = setTimeout(() => no(new Error('timeout')), LOAD_TIMEOUT_MS);
      });
      saved = await Promise.race([chrome.storage.local.get(STATE_KEYS), late]);
    } catch (e) {
      console.warn('[spoiler-umbrella] 設定を読めませんでした。同梱の初期値で動かします', e);
    } finally {
      clearTimeout(timer);
    }
    if (saved) {
      try {
        applyState(saved);
        loaded = true;
        return;
      } catch (e) {
        console.warn('[spoiler-umbrella] 設定の中身が壊れています。同梱の初期値で動かします', e);
      }
    }
    // もう動いているときは、いまの設定のまま続ける
    if (!loaded) {
      applyState({});
      loaded = true;
    }
    if (alive()) loadRetry = setTimeout(loadState, LOAD_RETRY_MS);
  }

  // 時間がきたら切り替わるもの（閉じた傘がひらく・予約で強くなる・提供が終わる）。
  // 読み込んである設定から求め直すだけなので、保存を読めないとき（拡張機能の更新のあとに残ったタブ）でも、ちゃんとひらく
  let state = {}; // いま使っている設定（applyState に渡したもの）
  let turnAt = null;
  let turnTimer = null;
  let turnNotice = null;
  // now: 強さを求めたのと同じ時刻を渡す。別々に求めると、そのあいだに時間がきたとき、ひらく予定がなくなってしまう
  function waitTurn(now = Date.now()) {
    clearTimeout(turnTimer);
    turnAt = SF.nextTurn(state.settings, config, now);
    // setTimeout は 24 日ほどより先を待てない（すぐ動いてしまう）ので、長いときは途中で待ち直す
    if (turnAt !== null) turnTimer = setTimeout(turn, Math.min(turnAt - now, 2 ** 31 - 1));
  }
  function turn() {
    if (turnAt === null || !ctx) return;
    const now = Date.now();
    if (now < turnAt) return waitTurn(now);
    const before = ctx.level;
    applyState(state);
    if (!before && ctx.level) turnNotice = T.turn.opened(SF.levelName(ctx.level));
    sayTurn();
    askStart();
  }
  // 知らせるのは、見ている画面だけ。隠れていたタブは、開いたときに伝える
  async function sayTurn() {
    await calm();
    if (!turnNotice || document.hidden) return;
    toast(turnNotice, { ms: 8000 });
    turnNotice = null;
  }

  // いま X を使っている本人の ID（左の列の「プロフィール」の行き先）。自分の投稿は隠さない（judge.js の isMine）。
  // 見つかるまで、投稿を判定するたびと、間をおいて自分でも探す（投稿を開いたページでは、左の列があとから出たときに、判定し直す
  // きっかけがなく、自分の投稿が隠れたまま残っていた。2026-12-24 の報告）。ページ全体を見るので、間をあける（0.5 秒、そのあとは 1 秒。
  // ログインしていないときや、窓がとても狭いときは、左の列がない）
  let me = null;
  let meNext = 0;
  let meWait = 500;
  let meTimer = 0;
  function findMe() {
    const now = performance.now();
    if (me || !ctx || now < meNext || document.hidden) return;
    meNext = now + meWait;
    const a = document.querySelector(sel.me);
    const m = a && /^\/([A-Za-z0-9_]{1,15})$/.exec(a.getAttribute('href') || '');
    if (!m) {
      clearTimeout(meTimer);
      meTimer = setTimeout(findMe, meWait + 20);
      meWait = Math.min(meWait * 2, 1000);
      return;
    }
    clearTimeout(meTimer);
    me = ctx.me = m[1].toLowerCase();
    rejudgeSome(new Set([me]), new Set());
  }

  function applyState(s) {
    const now = Date.now();
    state = s;
    config = SF.sanitizeConfig(s.remoteConfig && s.remoteConfig.body);
    sel = usingFallbackSelectors ? SF.DEFAULT_CONFIG.selectors : config.selectors;
    applyDynamicCss();
    const stop = SF.stopState(config);
    const shared = s.shared || {};
    const my = SF.decode(s.myWords, []);
    // 同梱の初期リストは、配布リストをまだ取得していないときだけ使う
    // （サーバーは同じ初期リストを開発者登録として持つので、開発者の取り消しが効くようにする）
    const init = shared.version ? { spoiler: '', related: '', authors: '' } : SF.INITIAL_LISTS;
    // みんなのリストから消えて間もない語（shared-list.js の keepVanished）。期限はここでも見る
    const kept = Object.entries(SF.decode(shared.kept, {}) || {}).filter(([, t]) => Date.now() - t < KEEP_VANISHED_MS).map(([w]) => w);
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
    const manual = s.manualAuthors || {};
    const next = {
      // 緊急停止中は何もしない（仕様 2.15）
      level: stop ? 0 : SF.effectiveLevel(s.settings, config, now),
      spoilerWords: words('spoiler', SF.decode(init.spoiler, []), SF.decode(shared.spoiler, []), kept),
      relatedWords: words('related', SF.decode(init.related, []), SF.decode(shared.related, [])),
      // 「この語は間違い」と「この語を外す」にした語は、このパソコンでは使わない
      ignoredWords: new Set([].concat(SF.decode(s.ignoredWords, []), SF.decode(s.knownWords, []).map((w) => w.v))),
      sharedAuthors: new Set([].concat(SF.decode(init.authors, []), SF.decode(shared.authors, []))),
      manualAuthors: manual,
      // 隠さない人（自分だけ）→ 選んだ時刻。以前の版で「FF14 勢から外した人」も、ここに入れる
      trustedAuthors: Object.assign(Object.fromEntries(Object.keys(manual).filter((h) => manual[h] === false).map((h) => [h, 1])), s.trustedAuthors),
      me,
      startTime: SF.startTime(config),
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
      now >= next.startTime, // 始まったら、隠さない人の画像をもう一度隠す
      sel,
    ]);
    ctx = next;
    // 保存まで届いた分は、この画面だけの控えから外す（別のタブや設定で「もう隠さない」にしたとき、この画面にも効くように）
    for (const k of localHidden) if (next.manualHidden.has(k)) localHidden.delete(k);
    rootMarks();
    // 語の配布が終わっても隠し続ける（終わったことだけ、1 回伝える）
    showStopBanner(stop || (SF.ended(config) && ctx.level > 0 ? { reason: 'ended', message: '' } : null));
    scheduleChecks();
    waitTurn(now);
    if (sig !== fullSig) {
      // 語の一覧・レベル・目印が変わった: 全部の投稿を判定し直す（見えている投稿から）
      fullSig = sig;
      gen += 1;
      resultCache.clear();
      rejudgeAll(!prev);
      guard.refresh();
      scheduleFlush();
      if (lastSelectors !== JSON.stringify(sel)) {
        lastSelectors = JSON.stringify(sel);
        scheduleVerify();
      }
      return;
    }
    // ほかは、変わった投稿者・投稿だけ判定し直す
    const handles = new Set();
    for (const k of ['manualAuthors', 'trustedAuthors'])
      for (const h of new Set([...Object.keys(prev[k]), ...Object.keys(next[k])])) if (prev[k][h] !== next[k][h]) handles.add(h);
    for (const h of crossedAuthors(prevStats, authorStats)) handles.add(h);
    const ids = new Set();
    for (const id of prev.manualHidden) if (!next.manualHidden.has(id)) ids.add(id);
    for (const id of next.manualHidden) if (!prev.manualHidden.has(id)) ids.add(id);
    for (const id of prev.sharedHidden) if (!next.sharedHidden.has(id)) ids.add(id);
    for (const id of next.sharedHidden) if (!prev.sharedHidden.has(id)) ids.add(id);
    if (handles.size || ids.size) rejudgeSome(handles, ids);
  }

  // ページ全体の目印。X がテーマを変えるときなどに html の class を書き直すと一緒に消えるので、付け直す（scheduleTheme）。
  // 監視の中ですぐに書き戻すと、同じことをするページや拡張機能と書き合いになって画面が固まる。次のフレームで、10 秒に 5 回まで
  let rootTries = 0;
  let rootSince = 0;
  function keepRootMarks() {
    if (!ctx || html.classList.contains('sf-on') === ctx.level > 0) return;
    const now = performance.now();
    if (now - rootSince > 10000) {
      rootSince = now;
      rootTries = 0;
    }
    if (++rootTries <= 5) rootMarks();
  }
  function rootMarks() {
    if (ctx.level <= 0) closeMenus(); // 閉じる前の状態に向けたメニューを残さない
    html.classList.toggle('sf-on', ctx.level > 0);
    html.classList.toggle('sf-hide-trends', ctx.level >= 1);
    html.classList.toggle('sf-hide-reco', ctx.level >= 1 && features.recommend);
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
      `[data-sf-action="hide"][data-sf-head] :is(${sel.text}, ${sel.media}, ${sel.card}):not(:is(${sel.user}, [data-sf-headrow]) *):not([data-sf-headrow]) { display: none !important; }`,
      `html.sf-hide-reco.sf-reco-page :is(${sel.recommend}), html.sf-hide-reco :is([data-testid="sidebarColumn"], aside) :is(${sel.recommend}) { display: none !important; }`,
      // 画像・動画の「傘のカバー」（content.css と同じ。遠隔設定の目印にも当てる）
      `:where([data-sf-action="blurMedia"] :is(${sel.media})) { position: relative; overflow: hidden; }`,
      `[data-sf-action="blurMedia"] :is(${sel.media}) > :not(.sf-mcover) { visibility: hidden !important; }`,
      `[data-sf-action="blurMedia"] :is(${sel.media})::before { content: ""; position: absolute; inset: 0; z-index: 5; border-radius: inherit; background: var(--sf-cover-pattern), var(--sf-cover-bg); box-shadow: inset 0 0 0 1px var(--sf-cover-line); visibility: visible; }`,
      `[data-sf-action="blurMedia"] :is(${sel.media})::after { content: "ネタバレの可能性"; position: absolute; inset: 0; z-index: 6; display: flex; align-items: center; justify-content: center; padding-top: 44px; box-sizing: border-box; font: 700 13px/1.3 var(--sf-font); color: var(--sf-cover-fg); background: var(--sf-cover-mark) no-repeat center calc(50% - 12px) / 30px 30px; visibility: visible; pointer-events: auto; cursor: default; }`,
      `[data-sf-action="blurMedia"][data-sf-media="many"] :is(${sel.media})::after { content: ""; padding-top: 0; background-position: center; background-size: 24px 24px; }`,
      // 案内（.sf-mcover）を置いた枠では、その下は見えない。見えない面も塗る手間は同じだけかかるので、
      // 下の色は 1 色だけにし（X の描き直しで案内が外れても、枠が空にならない）、印と文字は描かない
      `[data-sf-action="blurMedia"] :is([data-sf-host]:is(${sel.media}), [data-sf-host] :is(${sel.media}))::before { background: var(--sf-base) !important; box-shadow: none !important; }`,
      `[data-sf-action="blurMedia"] :is([data-sf-host]:is(${sel.media}), [data-sf-host] :is(${sel.media}))::after { visibility: hidden !important; }`,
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

  // 画面の上に出す知らせ（停止中・守れていない・つながらない）。重ならないよう、1 度に 1 つだけ出す
  let notice = null; // { why, node }
  function closeNotice(why) {
    if (!notice || (why && notice.why !== why)) return;
    notice.node.remove();
    notice = null;
  }
  function showNotice(why, text, buttons) {
    closeNotice();
    const node = el('div', 'sf-stop');
    node.setAttribute('role', why === 'stop' ? 'status' : 'alert');
    const press = (fn) => () => {
      closeNotice();
      if (fn) fn();
    };
    node.append(icon('umbrella'), el('span', 'sf-msg', text), ...buttons.map(([label, fn]) => button(label, press(fn), 'small')));
    html.appendChild(node);
    notice = { why, node };
  }
  // 投稿へのリンク（日時）はあるのに、投稿が 1 件も見つからない: X の画面が変わって、目印が当たらなくなった。
  // だまって素通りにしない。投稿が並ぶはずのページだけで見る（通知・メッセージ・記事などでは、投稿がなくてもふつう）
  const TIMELINE = /^\/(home|search|i\/bookmarks|i\/lists\/\d+|[A-Za-z0-9_]{1,15}\/status\/\d+)$/;
  let blindAt = 0;
  function blindCheck() {
    if (!ctx || ctx.level <= 0 || document.hidden || notice || !TIMELINE.test(location.pathname) || Date.now() - blindAt < 600000) return;
    if (document.querySelector(sel.article)) return;
    const ids = new Set();
    for (const a of document.querySelectorAll('a[href*="/status/"]')) {
      const m = /\/status\/(\d+)$/.exec(a.pathname || '');
      if (m) ids.add(m[1]);
    }
    if (ids.size < 3) return;
    blindAt = Date.now();
    showNotice('blind', T.warn.blind, [[T.warn.close]]);
  }

  function showStopBanner(stop) {
    if (!stop) return closeNotice('stop');
    const { reason, message } = stop;
    if ((notice && notice.why === 'stop') || sessionStorage.getItem('sf-stop-dismissed') === reason || (reason === 'ended' && state.endedSeen)) return;
    showNotice('stop', `${SF.CONFIG.APP_NAME}: ${SF.STOP_TEXT[reason]}${message ? ` ${message}` : ''}`, [
      [T.warn.close, () => {
        sessionStorage.setItem('sf-stop-dismissed', reason);
        // 終わったお知らせは、次に X を開いたときも出さない（緊急停止は、開き直すたびに伝える）
        if (reason === 'ended') chrome.storage.local.set({ endedSeen: true }).catch(() => {});
      }],
    ]);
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
    if (SF.ended(config)) return;
    checkTimer = setInterval(checkNow, config.checkSeconds * 1000);
  }
  listen(document, 'visibilitychange', () => {
    scheduleChecks();
    checkNow();
    if (!document.hidden) {
      turn(); // 眠っていたあいだに時間が過ぎていたら、すぐ切り替える
      sayTurn();
      askStart();
      scheduleTheme();
      scheduleFlush();
    } else flushMetrics();
  });
  listen(window, 'focus', () => {
    turn();
    checkNow();
  });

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
      state.authorStats = next;
      if (crossed.length) rejudgeSome(new Set(crossed), new Set());
      return;
    }
    // 続けて届いた変更は 1 回にまとめる。判定し直すかどうかは loadState が値を比べて決める
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(loadState, 200);
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'added') toastAdded(msg.result);
    // ポップアップが「このタブで隠した投稿」の数を聞く。「これまで」の数にもいまの分が入るよう、まだ送っていない分を先に渡す
    if (msg && msg.type === 'tabCount') {
      flushMetrics().then(() => sendResponse({ count: hiddenCount }));
      return true;
    }
  });

  // ---------- 判定と適用 ----------

  function textKey(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return 'noid:' + h;
  }

  // 傘のボタンを作り直すときは、前に測った場所に置く（カーソルが止まっていると測り直しが来ず、X のボタンに重なるため）
  const btnAt = new WeakMap();
  function cleanup(article) {
    article.querySelectorAll(':scope > .sf-menu-btn, :scope > .sf-menu').forEach((n) => {
      if (n.style.cssText) btnAt.set(article, n.style.cssText);
      n.remove();
    });
    article.querySelectorAll(BARS).forEach((n) => {
      if (n.closest(sel.article) === article) n.remove();
    });
    article.querySelectorAll('.sf-mcover').forEach(dropCover);
    unlabel(article);
    L.removeOutsideBar(article);
    delete article.dataset.sfAction;
    delete article.dataset.sfBar;
    delete article.dataset.sfMedia;
    delete article.dataset.sfHead;
    clearHighlight(article);
    L.clearConceal(article);
  }

  // 案内と帯（隠した投稿の案内・画像を隠した帯・開いた投稿の帯）
  const BARS = '.sf-ph, .sf-mediabar, .sf-revealbar';
  // 置き場所を決める道具（layout.js）に、いまの画面の目印を渡す
  const ownOf = (article) => L.ownOf(article, sel);
  const concealBody = (article, handle) => L.concealBody(article, handle, sel);
  const attachBar = (article, bar, handle) => L.attachBar(article, bar, handle, sel);
  const placeBar = (article, bar, handle, where) => L.placeBar(article, bar, handle, sel, where);

  // 読み上げ: X は article の名前（aria-labelledby）に本文の id を並べている。display: none にした本文も名前には入るので、
  // 隠しているあいだは、名前の行とカバーだけを指すように差し替える。X が新しい値を入れていたら、戻さない
  let labelSeq = 0;
  function relabel(article, ph) {
    const before = article.getAttribute('aria-labelledby');
    if (before === null) return;
    const head = article.querySelector('[data-sf-headrow]');
    const user = head && [...head.querySelectorAll(sel.user)].find((n) => n.id);
    ph.id = ph.id || `sf-cover-${++labelSeq}`;
    const now = [user && user.id, ph.id].filter(Boolean).join(' ');
    labelOf.set(article, { before, now });
    article.setAttribute('aria-labelledby', now);
  }
  const labelOf = new WeakMap();
  function unlabel(article) {
    const l = labelOf.get(article);
    if (!l) return;
    labelOf.delete(article);
    if (article.getAttribute('aria-labelledby') === l.now) article.setAttribute('aria-labelledby', l.before);
  }

  // カバーをかけた画像・動画（content.css の「傘のカバー」と同じ目印）
  const covered = (n) => !!n.closest('[data-sf-action="hide"]') || (!!n.closest('[data-sf-action="blurMedia"]') && !!n.closest(`${sel.media}, [data-sf-pic]`));
  // カバーの下の動画は再生させない（X が自動で再生しようとしても止める）。
  // 止めるたびに再生し直されると、止め合いで CPU を使い切るので、続けて 5 回止めたら、あとは音だけ消しておく
  const halted = new WeakMap(); // 動画 → 続けて止めた回数と、最後に止めた時刻
  listen(document, 'play',
    (ev) => {
      const v = ev.target;
      if (!(v instanceof HTMLMediaElement) || !covered(v)) return;
      const h = halted.get(v);
      const n = h && performance.now() - h.t < 1000 ? h.n + 1 : 1;
      halted.set(v, { n, t: performance.now() });
      if (n > 5) v.muted = true;
      else v.pause();
    },
    true
  );

  // 開くボタンと隠すボタンは、同じ場所で入れ替わる。ダブルクリックの 2 回目が「このまま表示」に、5 秒が切れた直後の「いま隠す」が
  // 「表示する」に当たると、開いたままになる。入れ替わった投稿では、ダブルクリックの 2 回目から（detail が 2 以上）と、
  // 時間で入れ替わってから 0.4 秒のあいだのクリックを受け取らない
  const swapped = new Map(); // 投稿 → いつまで受け取らないか（0 はダブルクリックだけ）
  const hush = (key, ms = 0) => {
    capSet(swapped);
    swapped.set(key, ms && performance.now() + ms);
  };
  listen(document, 'click',
    (ev) => {
      const a = ev.detail > 0 && swapped.size && ev.target instanceof Element && ev.target.closest('[data-sf-key]');
      const until = a ? swapped.get(a.dataset.sfKey) : undefined;
      if (until === undefined) return;
      if (ev.detail > 1 || performance.now() < until) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      } else swapped.delete(a.dataset.sfKey);
    },
    true
  );
  // Enter を押しつづけたときの自動の繰り返しは、1 回目だけ受け取る（作り直したボタンに焦点が移るので、次々に押してしまう）
  listen(document, 'keydown',
    (ev) => {
      if (!ev.repeat || ev.key !== 'Enter' || !(ev.target instanceof Element) || !ev.target.closest('.sf-btn, .sf-menu-btn, .sf-menu, .sf-stray')) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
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
      if (!article.dataset.sfDone && article.dataset.sfAction) article.dataset.sfDone = '1'; // 描くのを待たせていた投稿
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
  // ネタバレ語は黄、FF14の話題の語は青に分ける（同じ色だと、「FF14」までネタバレ語に見える）
  const HL = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function' ? { word: new Highlight(), topic: new Highlight() } : null;
  if (HL) for (const k of Object.keys(HL)) CSS.highlights.set(`sf-${k}`, HL[k]);
  const hlRanges = new WeakMap(); // 投稿 → 色を付けた範囲
  const whyOpened = (key) => (viewed.get(key) || {}).result || revealedWhy.get(key) || {};
  const byTopicWord = (key) => whyOpened(key).reason === SF.REASON.RELATED;
  function wordsFor(key) {
    if (feedbackDone.has(key)) return []; // 「この語は間違い」などで直したあと（取り消すまで）は、もう隠すもとではない
    const { matched } = whyOpened(key);
    return Array.isArray(matched) ? matched.filter(Boolean) : [];
  }
  function clearHighlight(article) {
    const rs = hlRanges.get(article);
    if (!rs) return;
    for (const rg of rs) for (const h of Object.values(HL)) h.delete(rg);
    hlRanges.delete(article);
  }
  // 表記をそろえた（SF.normalize）文字列の中で語を探し、元の文字の位置に戻して範囲を作る
  const UNIT_RE = /.[\uFF9E\uFF9F\u3099\u309A\p{M}]*/gsu;
  function highlightWords(article, key) {
    if (!HL) return 0;
    clearHighlight(article);
    // 外れた範囲（消えた投稿のもの）を片付ける
    for (const h of Object.values(HL)) for (const rg of [...h]) if (!rg.startContainer.isConnected) h.delete(rg);
    const words = wordsFor(key);
    if (!words.length) return 0;
    const paint = byTopicWord(key) ? HL.topic : HL.word;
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
          norm += n;
          // 🥳 のような絵文字は、1 文字でも length は 2。indexOf の位置と合うよう、length の数だけ入れる
          for (let i = 0; i < n.length; i++) src.push([node, m.index, m.index + m[0].length]);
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
          paint.add(rg);
        }
      }
    }
    hlRanges.set(article, ranges);
    return ranges.length;
  }
  function refreshHighlight(article) {
    if (!HL) return;
    const key = article.dataset.sfKey;
    const open = key && isOpen(key);
    const rs = hlRanges.get(article);
    if (!open) {
      if (rs) clearHighlight(article);
      return;
    }
    if (rs && rs.every((rg) => rg.startContainer.isConnected && rg.endContainer.isConnected && !rg.collapsed)) return;
    highlightWords(article, key);
  }
  function failSafe(article, err) {
    failCount++;
    if (failCount <= 3) console.warn('[spoiler-umbrella] 判定できなかった投稿を隠しました', err);
    try {
      cleanup(article);
      delete article.dataset.sfKey; // 次に中身が変わったら、もう一度判定する
      article.dataset.sfAction = SF.ACTION.HIDE;
      const show = button(T.cover.show, () => {
        unlabel(article);
        ph.remove();
        article.dataset.sfAction = SF.ACTION.SHOW;
      }, 'small');
      const ph = D.cover(T.cover.title, T.cover.reason.failsafe, 0, [show]);
      article.appendChild(ph);
      relabel(article, ph);
    } catch (e) {
      // 案内も出せないときは、投稿の中身だけ隠す（data-sf-action="hide"）
    }
    article.dataset.sfDone = '1';
  }

  // 画像の目印（sel.media）が当たらない画像（リンクのカードの絵など）にも、カバーの目印を付ける
  const markPics = (article) => {
    for (const p of SF.otherPics(article, sel)) p.parentElement.dataset.sfPic = '1';
  };
  const picsMarked = (article) => SF.otherPics(article, sel).every((p) => p.parentElement.dataset.sfPic);
  // 付けたカバー・帯・目印が、X の描き直しで消えていないか
  function intact(article) {
    const d = article.dataset;
    const has = (q) => [...article.querySelectorAll(q)].some(ownOf(article));
    if (d.sfAction === SF.ACTION.HIDE) return has('.sf-ph') && (!d.sfHead || has('[data-sf-headrow]'));
    if (d.sfAction === SF.ACTION.BLUR_MEDIA) {
      const hosts = L.coverHosts(article, sel);
      return (hosts.length ? hosts.every((n) => n.querySelector('.sf-mcover')) : has('.sf-mediabar') || L.hasOutsideBar(article)) && picsMarked(article);
    }
    return !d.sfBar || has('.sf-revealbar') || L.hasOutsideBar(article);
  }
  // 付け直しは 2 秒に 5 回まで。こちらが触るたびに X（やほかの拡張機能）が投稿を作り直すと、付け直しと作り直しが終わらず、画面が固まる
  const REPAIR_MAX = 5;
  const REPAIR_MS = 2000;
  const repairs = new WeakMap(); // 投稿 → { n, t }
  function mayRepair(article) {
    const now = performance.now();
    const r = repairs.get(article);
    if (!r || now - r.t > REPAIR_MS) return !!repairs.set(article, { n: 1, t: now });
    if (++r.n <= REPAIR_MAX) return true;
    // あきらめるときは、隠す側に倒す（名前の行も含めて、投稿の中身をまるごと消したままにする）。あとで 1 度だけ付け直してみる
    // 画像だけを隠していた投稿は、作り直された画像に目印がないとき（リンクのカードの絵など。content.css の目印に当たらない）だけ
    if (article.dataset.sfAction === SF.ACTION.HIDE) delete article.dataset.sfHead;
    else if (article.dataset.sfAction === SF.ACTION.BLUR_MEDIA && !picsMarked(article)) article.dataset.sfAction = SF.ACTION.HIDE;
    if (r.n === REPAIR_MAX + 1) {
      setTimeout(() => {
        pending.add(article);
        scheduleFlush();
      }, REPAIR_MS);
    }
    return false;
  }
  // いま当てている判定。同じ判定なら、カバーを作り直さない（押している途中のボタンや、キーボードで選んでいた場所が消えるため）
  const applied = new WeakMap();
  const sameResult = (a, b) =>
    a.action === b.action &&
    a.reason === b.reason &&
    !!a.again === !!b.again &&
    !!a.related === !!b.related &&
    (a.stage === 'off') === (b.stage === 'off') && // 傘のボタンがあるかどうか
    (a.matched || []).join('\n') === (b.matched || []).join('\n');

  function processOne(article, relaxLater) {
    if (!ctx) return;
    const info = SF.extract(article, sel);
    // ID が読めない投稿（広告など）は、投稿者と本文で見分ける（本文だけだと、文のない広告がすべて同じ投稿になる）
    const key = info.id || textKey(`${info.handle || ''}|${info.base}`);
    // 本文や画像があとから描かれることがあるので、中身が変わったら判定し直す
    const sig = textKey([info.text, info.hasMedia, info.handle, info.quotedHandle, info.quotedId, info.hasQuote, info.repostedBy].join('|'));
    // （中身が同じでも、X が投稿の中を作り直すと、カバー・帯・目印が一緒に消える。そのときは付け直す）
    const whole = article.dataset.sfKey !== key || intact(article);
    if (!whole && !mayRepair(article)) return;
    if (article.dataset.sfKey === key && article.dataset.sfSig === sig && article.dataset.sfGen === String(gen)) {
      if (whole) return;
      // 画像の要素だけが作り直されたときは、カバーのボタンだけ付け直す（帯や傘のボタンには触らない）
      if (article.dataset.sfAction === SF.ACTION.BLUR_MEDIA && !article.querySelector('.sf-mediabar') && mendCovers(article)) return;
    }
    const was = applied.get(article);
    // rejudge は sfGen を空にして、必ず作り直させる（ボタンの並びが変わるときなど）
    const keep = article.dataset.sfKey === key && article.dataset.sfGen !== '' && whole && was;
    // 同じ投稿の中身が変わったときの、前の判定（設定が変わったときは gen が変わり、控えも消えている）
    const before = info.id ? resultCache.get(info.id) : null;
    if (before) info.by = before.by;
    if (before && before.sig !== sig) resultCache.delete(info.id);

    if (grew(key, info)) {
      for (const m of [peeking, revealed, revealedWhy, feedbackDone, unread]) m.delete(key);
      askedAgain.set(key, (askedAgain.get(key) || 0) + 1);
      if (info.id) resultCache.delete(info.id);
    }
    if (isOpen(key)) {
      // 拡大表示の案内から先に開いた投稿が、いま描かれた: 投稿のカバーから開いたときと同じ帯（隠す・もう隠さない など）を出す
      if (unread.has(key)) {
        viewed.set(key, { result: unread.get(key), info });
        unread.delete(key);
        keepWhy(key);
      }
      if (keep && was.stage === 'revealed' && article.dataset.sfSig === sig) {
        article.dataset.sfGen = String(gen);
        return;
      }
      mark(article, key, sig, info);
      apply(article, { action: SF.ACTION.SHOW, stage: 'revealed' }, info, key);
      const marked = highlightWords(article, key);
      const bar = peeking.has(key) ? peekBar(article, key, marked) : knownBar(article, key, marked);
      const v = viewed.get(key);
      if (bar) placeBar(article, bar, info.handle, v && v.result && v.result.action === SF.ACTION.BLUR_MEDIA ? 'media' : 'head');
      return;
    }
    const t0 = performance.now();
    let result =
      localHidden.has(key) && ctx.level > 0
        ? { action: SF.ACTION.HIDE, reason: SF.REASON.MANUAL, stage: 'cache' }
        : SF.judge(info, ctx);
    const ms = performance.now() - t0;
    // 同じ投稿の判定は、中身が増えて強くなることはあっても、中身が消えて弱くなることはない。
    // X は隠した部分（リンクのカードなど）の中身を外すことがあり、そのたびに「出す」に戻すと、
    // 出す → X がカードを描く → 隠す → X がカードを外す…をくり返して、投稿がチカチカしていた。
    // 弱めるのは、設定が変わったとき（gen が変わる）と、FF14 勢の登録などで控えを消したとき、あとから自分の投稿だと分かったときだけ
    // （ほかの人の投稿を引用した自分の投稿は別。X が引用の中身を外すと、自分の文だけに見えて、引用が見えてしまう）
    if (before && before.sig !== sig && !(result.stage === 'mine' && (!before.other || info.quotedHandle)) && RANK[result.action] < RANK[before.action]) {
      result = { action: before.action, reason: before.reason, matched: before.matched, again: before.again, other: before.other, stage: 'kept', related: result.related };
    }
    // 当て方が今と同じなら、付け直さない（中身の印だけ新しくする）。
    // 話題の語で隠した投稿に、ネタバレ語のあるカードがあとから付いたときは、カバーの理由も書き直す（理由を見て開くかを決めるため）。
    // 逆のときは書き直さない。X は隠れたカードの中身を出し入れするので、そのたびに理由が入れ替わってしまう
    const stronger = was && STRONG.includes(result.reason) && !STRONG.includes(was.reason);
    if (whole && article.dataset.sfKey === key && article.dataset.sfAction === result.action && ((article.dataset.sfGen === String(gen) && !stronger) || (keep && sameResult(was, result)))) {
      article.dataset.sfSig = sig;
      article.dataset.sfGen = String(gen);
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
      if (result.action === SF.ACTION.BLUR_MEDIA) attachCovers(article, result, info, key);
      if (info.id) remember(info.id, Object.assign({}, before || {}, memo(result, info, sig)));
      return;
    }
    if (info.id && result.stage !== 'cache' && result.stage !== 'off') {
      // 'kept' も控える（次に中身が変わったときも、強い方を保つ）
      remember(info.id, memo(result, info, sig));
    }
    if (relaxLater && article.dataset.sfAction === SF.ACTION.HIDE && result.action !== SF.ACTION.HIDE) {
      relaxQueue.add(article);
      scheduleIdle();
      return;
    }
    if (result.stage !== 'off' && !counted.has(key)) {
      capSet(counted);
      counted.add(key);
      recordMetrics(result, ms, info.id);
    }
    if (result.related && info.handle && info.id && !relatedSent.has(info.id)) {
      capSet(relatedSent);
      relatedSent.add(info.id);
      queueRelated(info.handle, info.id);
    }
    mark(article, key, sig, info);
    apply(article, result, info, key);
    if (info.id) guard.sync(info.id);
  }

  // 投稿ごとに控える判定。人（投稿者・引用元・リポストした人）が変わったときに、探して消せるようにする
  const memo = (r, info, sig) => ({
    action: r.action, reason: r.reason, matched: r.matched, again: r.again, sig,
    h: info.handle, qh: info.quotedHandle, rb: info.repostedBy, qid: info.quotedId,
    // 理由になった人。リポストで見た投稿を開くと、リポストした人は画面にいなくなる
    by: r.reason === SF.REASON.AUTHOR ? blamedAuthor(info) : null,
    // ほかの人（か、だれか読めない人）の投稿を引用しているか
    other: info.quotedHandle ? info.quotedHandle !== ctx.me : !!r.other || info.hasQuote,
  });

  // X は表示の部品を使い回すので、別の投稿になっていたら作り直す。判定し直しで探せるよう、投稿者と引用元を印にしておく
  function mark(article, key, sig, info) {
    const d = article.dataset;
    if (d.sfKey || d.sfAction || d.sfDone) cleanup(article); // はじめて見る投稿には、片付けるものがない
    d.sfKey = key;
    d.sfSig = sig;
    d.sfGen = String(gen);
    setOrDelete(d, 'sfH', info.handle);
    setOrDelete(d, 'sfQh', info.quotedHandle);
    setOrDelete(d, 'sfQid', info.quotedId);
    setOrDelete(d, 'sfRb', info.repostedBy || info.by);
  }
  function setOrDelete(d, k, v) {
    if (v) {
      if (d[k] !== v) d[k] = v;
    } else if (k in d) delete d[k];
  }

  // シークレットウィンドウか。見た投稿の控え（クリアしたら読む・FF14 の話題を投稿した人・隠した数）を、パソコンに残さない
  const incognito = !!(chrome.extension && chrome.extension.inIncognitoContext);

  // FF14 の話題の投稿は、2 秒ぶんまとめて背景に送る（1 件ごとにやりとりしない）
  let relatedQueue = [];
  let relatedTimer = null;
  function queueRelated(handle, id) {
    if (incognito) return;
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
    applied.set(article, result);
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
      relabel(article, ph);
      article.querySelectorAll('video').forEach((v) => v.pause());
      rememberForLater(info, result);
    } else if (result.action === SF.ACTION.BLUR_MEDIA) {
      // 操作は画像のカバーの中に置く。画像がまだ描かれていないときだけ、これまでの帯を出す
      if (!attachCovers(article, result, info, key)) attachBar(article, mediaBar(article, result, info, key), info.handle);
      // 画像が並ぶ投稿・引用の中に画像がある投稿は、カバーに傘の印だけ出す（content.css。小さくて文字が収まらない）。動画は止めておく
      // 動画は外側と内側の 2 つが当たるので、いちばん外側だけ数える
      const media = [...article.querySelectorAll(sel.media)].filter((m) => !m.parentElement.closest(sel.media));
      if (media.length > 1 || media.some((m) => SF.inQuote(m, article))) article.dataset.sfMedia = 'many';
      markPics(article);
      article.querySelectorAll('video').forEach((v) => v.pause());
    }
    if (ctx.level > 0 && result.stage !== 'off' && result.stage !== 'mine') {
      const b = article.appendChild(menuButton(article, info, key, result));
      if (btnAt.has(article)) b.style.cssText = btnAt.get(article);
    }
    article.dataset.sfDone = '1';
    if (focusNext && focusNext.key === key && performance.now() < focusNext.until && document.activeElement === document.body) {
      const next = article.querySelector('.sf-ph button') || article.querySelector(':scope > .sf-menu-btn');
      if (next) next.focus({ preventScroll: true });
    }
  }
  let focusNext = null;

  function rejudge(article) {
    article.dataset.sfGen = '';
    process(article);
  }

  function rejudgeKey(key) {
    document.querySelectorAll(sel.article).forEach((a) => {
      if (a.dataset.sfKey === key) keepFocus(a, () => rejudge(a));
    });
    guard.changed(key);
    hush(key);
  }
  // 押したボタンごと作り直すので、何もしないとフォーカスがページの先頭に戻る。キーボードで使っているとき（:focus-visible）だけ、
  // 同じ投稿の新しい帯・カバーの最初のボタンに移す（マウスのときは動かさない）
  function keepFocus(article, fn) {
    const at = document.activeElement;
    const ours = at && article.contains(at) && at.closest('.sf-ph, .sf-mediabar, .sf-revealbar, .sf-mcover') && at.matches(':focus-visible');
    fn();
    if (!ours) return;
    const next = article.querySelector('.sf-ph button, .sf-revealbar button, .sf-mcover button, .sf-mediabar button');
    if (next) next.focus({ preventScroll: true });
  }

  // 「この語を外す（自分だけ）」に使う控え。「5 秒だけ見る」から「このまま表示」で開いたときも残す
  function keepWhy(key) {
    const v = viewed.get(key);
    if (!v || !v.result) return;
    if (!v.result.matched || !v.result.matched.length) revealedWhy.delete(key); // 前に語で隠れていた控えを、いまの理由と取り違えない
    else if (!feedbackDone.has(key)) revealedWhy.set(key, v.result);
  }
  function reveal(article, key, result, info) {
    if (result) viewed.set(key, { result, info });
    revealed.add(key);
    keepWhy(key);
    keepFocus(article, () => rejudge(article));
    guard.changed(key);
    hush(key);
  }

  // いま開いているか（傘を閉じているあいだは、どの投稿もふつうに見えているので、帯も色も出さない）
  const isOpen = (key) => ctx.level > 0 && (peeking.has(key) || revealed.has(key));
  // 画像・人・話題の語が理由で開いた投稿に、あとから（さらに表示・投稿を開いた・翻訳・カード）ネタバレ語や断り書きが出てきたか。
  // 開くときには伝えていない理由なので、もう一度隠して聞く。X が中身を出し入れし続けてもかならず開けるように、3 回まで
  const STRONG = [SF.REASON.SPOILER, SF.REASON.CARE];
  const MILD = [SF.REASON.MEDIA_ALL, SF.REASON.AUTHOR, SF.REASON.RELATED]; // ほかの理由では、ネタバレかもしれないと伝えてから開いている
  const byText = (info) => STRONG.includes(SF.judge(info, Object.assign({}, ctx, { cache: null, manualHidden: null, sharedHidden: null })).reason);
  function grew(key, info) {
    if (!isOpen(key) || askedAgain.get(key) >= 3) return false;
    const v = viewed.get(key);
    if (!v || !v.info) return unread.has(key) && MILD.includes(unread.get(key).reason) && byText(info);
    return MILD.includes(v.result.reason) && v.info.text !== info.text && byText(info) && !byText(v.info);
  }
  // 拡大表示の案内（guard.js）から、why の理由で開いた。投稿のカバーから開いたときと同じように控える（前に別の理由で見たときの控えとは比べない）。
  // 投稿がまだ画面にないときは、文が届いてから確かめる（unread）
  function openedOutside(id, why) {
    const told = resultCache.get(id);
    const a = document.querySelector(`[data-sf-key="${id}"]`);
    if (a) {
      const result = told && told.reason === why ? told : { action: SF.ACTION.BLUR_MEDIA, reason: why };
      viewed.set(id, { result, info: Object.assign(SF.extract(a, sel), told && { by: told.by }) });
    } else {
      viewed.delete(id);
      unread.set(id, told && told.reason === why ? told : { action: SF.ACTION.BLUR_MEDIA, reason: why });
    }
  }

  // 「5 秒だけ見る」: 時間がたったら元に戻す（仕様 2.16）
  function peekFor(key) {
    const until = Date.now() + PEEK_MS;
    peeking.set(key, until);
    setTimeout(() => {
      // 途中で隠して、もう一度見ているときは、新しいほうの 5 秒を使う
      if (peeking.get(key) !== until) return;
      peeking.delete(key);
      rejudgeKey(key);
      hush(key, 400);
    }, PEEK_MS);
  }
  function peek(article, key, result, info) {
    if (result) viewed.set(key, { result, info });
    peekFor(key);
    keepFocus(article, () => rejudge(article));
    guard.changed(key);
    hush(key);
    // 縦長の画像では、画像の下に置いた帯が画面の外に出る。見えるところまで画面を送る（隠し直す予約のあとで行う。ここで失敗しても隠し直せる）
    const bar = article.querySelector('.sf-revealbar');
    if (bar) bar.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }

  // 色を付けた語があるときは、帯でそう伝える（語そのものは帯に書かない）
  // カバーと帯に出す言葉（texts.js）
  const T = SF.TEXT;
  // 「隠しすぎ（記録だけ）」を出すか。押してもこのパソコンに回数が残るだけなので、いったん出さない（2026-12-21）。
  // 戻すときは true にする。みんなの「見えた」で隠れた投稿の「隠しすぎ（みんなに報告）」は票を送るので、いつも出す
  const SHOW_RECORD_ONLY = false;
  // まちがいを直すボタンは、カバーと帯の 2 段目に分ける
  const withFix = (box, buttons) => D.withFix(box, T.opened.fix, buttons);
  const markedText = (key) => T.opened.marked[byTopicWord(key) ? 'related' : 'spoiler'];
  function peekBar(article, key, marked) {
    // 残りの秒は、左の丸の中の数字だけで見せる（文は変えない。毎秒読み上げられないように、数字は読み上げから外す）
    const count = el('span', 'sf-count');
    count.setAttribute('aria-hidden', 'true');
    let shown = 0;
    const tick = () => {
      // 最初の 1 回は、帯をまだ投稿に付けていない。付いているかどうかは 2 回目から見る
      if (!peeking.has(key) || (shown && !bar.isConnected)) return;
      const left = Math.max(0, Math.ceil((peeking.get(key) - Date.now()) / 1000));
      if (left !== shown) count.textContent = String((shown = left));
      if (left > 0) setTimeout(tick, 250);
    };
    const bar = D.openBar(count, T.peek.title, marked ? markedText(key) : '', [
      button(T.peek.keep, () => {
        peeking.delete(key);
        revealed.add(key);
        keepWhy(key);
        rejudgeKey(key);
      }, 'small'),
      button(T.peek.hideNow, () => {
        peeking.delete(key);
        rejudgeKey(key);
      }, 'small'),
    ]);
    tick();
    return withFix(bar, [...knownButton(key, seenWhy(key)), ...feedbackButtons(article, key, 'small')]);
  }

  // 「この語を外す（自分だけ）」。押すとその語をこのパソコンでだけ使わない（サーバーには送らない）。
  // 5 秒見ているあいだ・見たあとのカバー・開いたあとの帯で、同じものを出す（「みんなに報告」だけを見せない）
  function knownButton(key, why) {
    if (!why || !why.matched || !why.matched.length || feedbackDone.has(key)) return [];
    return [
      button(T.known.label(why.matched.length), online(async () => {
        const open = revealed.has(key);
        peeking.delete(key);
        revealed.add(key);
        revealedWhy.delete(key);
        rejudgeKey(key);
        await send({ type: 'markKnown', words: why.matched });
        toastUndo(T.known.toast(why.matched.length), T.known.undone, async () => {
          if (open) revealedWhy.set(key, why);
          else revealed.delete(key);
          await send({ type: 'unmarkKnown', value: why.matched });
          rejudgeKey(key);
        });
      }), 'small', { tag: T.tag.me, tip: T.known.tip }),
    ];
  }
  // 見た投稿の理由（まだ見ていなければ空）
  const seenWhy = (key) => (viewed.get(key) || {}).result;
  // 開いた投稿の帯
  function knownBar(article, key, marked) {
    const why = revealedWhy.get(key);
    const fb = feedbackButtons(article, key, 'small');
    const v = viewed.get(key);
    // 報告を済ませた投稿と、見ていない投稿には出さない。報告のボタンがない理由（タグ・引用・画像の設定・手動）でも、
    // 見た投稿には理由と「隠す」を出す
    if (!why && !fb.length && (!v || feedbackDone.has(key))) return null;
    const from = why || (v && v.result) || {};
    const { reason } = from;
    const bar = D.openBar(icon('closed'), marked ? markedText(key) : T.opened.why[from.again ? 'again' : reason] || '', '', [
      button(T.opened.rehide, () => {
        revealed.delete(key);
        revealedWhy.delete(key);
        // 語や人を外した・強さを下げたあとは、隠す理由がもうないことがある。押したとおり、この画面で隠す（だれにも送らない）
        if (SF.judge(SF.extract(article, sel), ctx).action === SF.ACTION.SHOW) localHidden.add(key);
        rejudgeKey(key);
      }, 'small', { say: T.opened.rehideSay }),
    ]);
    const fix = [];
    fix.push(...knownButton(key, why));
    if (reason === SF.REASON.MANUAL && v && v.info && (v.info.id || localHidden.has(key))) {
      fix.push(
        button(T.unhide.label, online(() => {
          const { id } = v.info;
          unmark(key, id);
          if (id) send({ type: 'unhidePost', id });
          // ネタバレ語など、ほかの理由でも隠れる投稿は、開いたまま、その理由の帯に替える（押したとたんにたたむと、効かなかったように見える）
          const other = SF.judge(v.info, ctx);
          const free = other.action === SF.ACTION.SHOW;
          if (free) {
            revealed.delete(key);
            viewed.delete(key);
          } else {
            viewed.set(key, { result: other, info: v.info });
            keepWhy(key);
          }
          rejudgeKey(key);
          toastUndo(free ? T.unhide.toast : T.unhide.toastOther, T.unhide.undone, () => {
            revealed.delete(key);
            revealedWhy.delete(key);
            viewed.set(key, v);
            localHidden.add(key);
            rejudgeKey(key);
            if (id) send({ type: 'hidePost', id });
          });
        }), 'small', { tip: T.unhide.tip })
      );
    }
    fix.push(...fb);
    return withFix(bar, fix);
  }

  // 自分で隠した印を、保存を待たずにこの画面から外す（この投稿を引用している投稿も）
  function unmark(key, id) {
    localHidden.delete(key);
    if (!id) return;
    ctx.manualHidden = new Set([...ctx.manualHidden].filter((x) => x !== id));
    rejudgeSome(new Set(), new Set([id]));
  }

  // 「FF14 勢」が理由のとき、その理由になった人（本人・引用元・リポストした人。画面にいなければ、前に見たときの控え info.by）
  function blamedAuthor(info) {
    const hit = [[info.handle, info.displayName], [info.quotedHandle, info.quotedDisplayName], [info.repostedBy, '']].find(([h, name]) => SF.blame(h, name, info, ctx));
    return hit ? hit[0] : info.by || null;
  }

  // 話題の語・FF14 勢が理由で隠れていたとき: その人を、自分の画面だけで隠さないようにする（ほかの人には何も送らない）
  function trustButton(info, reason, key, variant, onDone) {
    // 話題の語: もう「隠さない人」なのに隠れているのは、引用元がほかの人だから。その人を出す
    const handle = reason === SF.REASON.AUTHOR ? blamedAuthor(info) : SF.trustOf(info.handle, ctx) ? info.quotedHandle : info.handle;
    if (!handle) return null;
    return button(T.trust.label(handle, handle === info.handle), online(() => trustNow(handle, onDone())), variant, { tag: T.tag.me, tip: T.trust.tip(handle) });
  }

  // 続けて並んでも同じ絵に見えないよう、眺めの位置と寄りを 3 通りに変える（投稿の ID で決めるので、描き直しても変わらない）
  const viewOf = (key) => key.charCodeAt(key.length - 1) % 3;
  // 見る前は「5 秒だけ見る」「表示する」だけ。「表示する」は右端に置き、開いたあとの「隠す」と同じ場所にする
  const lookButtons = (article, result, info, key) => [
    button(T.cover.peek, () => peek(article, key, result, info), 'small'),
    button(T.cover.show, () => reveal(article, key, result, info), 'small'),
  ];
  function placeholder(article, result, info, key) {
    // 理由に語そのものは書かない（仕様 2.8）
    const ph = D.cover(T.cover.title, T.cover.reason[result.reason] || '', viewOf(key), lookButtons(article, result, info, key));
    // 5 秒見て隠し直したあとは、判断の報告を 2 段目に出す。見たあとで理由が変わったら、もう一度見るまで出さない
    // （「この語を外す」が、カバーの言う語ではなく、前に見たときの語を外してしまう）
    const seen = seenWhy(key);
    const same = seen && seen.reason === result.reason && String(seen.matched || '') === String(result.matched || '');
    return same ? withFix(ph, [...knownButton(key, seen), ...feedbackButtons(article, key, 'small')]) : ph;
  }

  // 画像のカバー: 操作を画像の枠の中に置く（帯を足さないので、投稿の高さは変わらない）。
  // 小さな枠では、CSS（@container）が文字を消して傘の丸いボタンだけにする。画像の描き直しで消えたら付け直す。
  // 下の色（content.css の ::before / ::after）は残すので、カバーが外れても画像は見えない
  const coverOf = new WeakMap(); // 画像を隠した投稿 → 付け直すときに使う判定
  function mendCovers(article) {
    if (!coverOf.has(article)) return false;
    markPics(article);
    return attachCovers(article, ...coverOf.get(article));
  }
  // 読み上げ: 画像の代わりの文（aria-label）は、画像を見えなくしても、リンクと投稿の名前に入って読まれる。
  // 隠しているあいだは、カバーの題に差し替える。X が新しい文を入れていたら、戻さない（判定は img の alt を読むので、変わらない）
  const altOf = new WeakMap(); // 画像の箱・カードのリンク → { before, now }
  const altNodes = (host) => [host, ...host.querySelectorAll(`:is(${sel.media})[aria-label], a[aria-label]`)].filter((n) => n.hasAttribute('aria-label'));
  function hushAlt(host, title) {
    for (const n of altNodes(host)) {
      const before = n.getAttribute('aria-label');
      if (before === title) continue;
      altOf.set(n, { before, now: title });
      n.setAttribute('aria-label', title);
    }
  }
  function dropCover(n) {
    const host = n.parentElement;
    delete host.dataset.sfHost;
    for (const m of altNodes(host)) {
      const alt = altOf.get(m);
      if (alt && m.getAttribute('aria-label') === alt.now) m.setAttribute('aria-label', alt.before);
      altOf.delete(m);
    }
    n.remove();
  }
  function attachCovers(article, result, info, key) {
    const hosts = L.coverHosts(article, sel);
    coverOf.set(article, [result, info, key]);
    // 枚数が増えて枠が変わったときは、前の枠のカバーを外してから、新しい枠に置く
    article.querySelectorAll('.sf-mcover').forEach((n) => {
      if (!hosts.includes(n.parentElement)) dropCover(n);
    });
    for (const host of hosts) {
      const title = T.media.title(!!host.querySelector('video'));
      hushAlt(host, title);
      if (host.querySelector(':scope > .sf-mcover')) continue;
      host.dataset.sfHost = '1';
      host.appendChild(D.mediaCover(title, T.media.reason[result.again ? 'again' : result.reason] || '', viewOf(key), ...lookButtons(article, result, info, key)));
    }
    return hosts.length > 0;
  }

  // 見たあとに出すボタン: 「この語は間違い」「この人は隠さない」「隠しすぎ」。
  // 語や人に何かをするボタンを先に、感想の「隠しすぎ」を最後に並べる。名前のうしろの札で、だれに届くかを言う
  // 語の配布が終わったあとは、みんなへの報告は送らない（background.js の report）。押しても届かないボタンは出さない
  const canReport = () => !SF.ended(config);
  function feedbackButtons(article, key, variant) {
    const v = viewed.get(key);
    if (!v || feedbackDone.has(key)) return [];
    const { result, info } = v;
    // 押したら、すぐに開いて効かせる。返すのは取り消したとき用で、押す前の見え方（開いていた・カバーのまま）に戻す
    const done = () => {
      const open = revealed.has(key);
      const why = revealedWhy.get(key);
      feedbackDone.add(key);
      peeking.delete(key);
      revealedWhy.delete(key);
      revealed.add(key);
      rejudgeKey(key);
      return () => {
        feedbackDone.delete(key);
        if (why) revealedWhy.set(key, why);
        if (!open) revealed.delete(key);
      };
    };
    const out = [];
    // 「間違い」の票は、もとになった語が 1 つのときだけ。2 つ以上あると、どの語のことかわからないまま、
    // 本物のネタバレ語にも票が入ってしまう（票がそろうと、みんなのリストから外れる）
    if (result.reason === SF.REASON.SPOILER && result.matched && result.matched.length === 1 && canReport()) {
      out.push(
        // 押したらすぐ効かせ、8 秒は取り消せるようにする（ブラウザーの確認の窓は、X を止めてしまううえ、
        // 続けて出すと「これ以上表示しない」で黙って押せなくなる）
        button(T.wrong.label, online(() => {
          send({ type: 'reportWrong', words: result.matched });
          const back = done();
          toastUndo(T.wrong.toast, T.wrong.undone, async () => {
            back();
            await send({ type: 'undoWrong', words: result.matched });
            rejudgeKey(key);
          });
        }), variant, { tag: T.tag.all, tip: T.wrong.tip })
      );
    }
    if ([SF.REASON.AUTHOR, SF.REASON.RELATED].includes(result.reason) && info) {
      const b = trustButton(info, result.reason, key, variant, done);
      if (b) out.push(b);
    }
    // みんなの「見えた」で隠れていた投稿なら、その投稿に「間違い」を 1 票送る（そろうと配布から外れる）。
    // それ以外は、このパソコンに回数を残すだけ
    const votes = result.reason === SF.REASON.REPORTED && info && info.id && canReport();
    if (!votes && !SHOW_RECORD_ONLY) return out;
    out.push(
      button(T.overhide.label, online(() => {
        send({ type: 'reportOverhide' });
        if (votes) send({ type: 'reportPostWrong', id: info.id });
        const back = done();
        if (!votes) return toast(T.overhide.toast);
        toastUndo(T.overhide.toastVote, T.overhide.undone, () => {
          back();
          send({ type: 'undoPostWrong', id: info.id });
          rejudgeKey(key);
        });
      }), variant, votes ? { tag: T.tag.all, tip: T.overhide.tipVote } : { tag: T.tag.log, tip: T.overhide.tip })
    );
    return out;
  }

  function mediaBar(article, result, info, key) {
    const bar = stopClicks(el('div', 'sf-mediabar'));
    bar.append(icon('image'), el('span', 'sf-msg', T.media.bar), ...lookButtons(article, result, info, key));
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
  const OUR_PARTS = '.sf-menu-btn, .sf-menu, .sf-ph, .sf-mediabar, .sf-revealbar, .sf-mcover';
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
  // 自分の部品だけが外されたとき（隠れたままだが、押せるものがない）は、カーソルか焦点が来たら付け直す
  const lookedAt = new WeakMap();
  function recover(article) {
    const now = performance.now();
    if (!ctx || now - (lookedAt.get(article) || -1e9) < 500) return;
    lookedAt.set(article, now);
    if (!intact(article)) process(article);
  }
  const placedAt = new WeakMap();
  listen(document, 'pointerover',
    (ev) => {
      const a = ev.target instanceof Element && ev.target.closest('[data-sf-done]');
      if (a) recover(a);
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
  listen(document, 'focusin', (ev) => {
    const a = ev.target instanceof Element && ev.target.closest('[data-sf-done]');
    if (!a) return;
    recover(a);
    placeMenuButton(a);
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
  listen(document, 'click',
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
      m.addEventListener('keydown', (e) => menuKeys(e, m, b));
    },
    true
  );

  function menuKeys(e, m, opener) {
    const items = [...m.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
    if (go !== undefined) items.at(go % items.length).focus({ preventScroll: true });
    else if (e.key === 'Escape' || e.key === 'Tab') {
      opener.focus({ preventScroll: true }); // 先に戻す。閉じたあとは傘のボタンが display: none になり、焦点を受け取れない
      closeMenus();
      if (e.key === 'Tab') return; // 傘のボタンから、次の要素へ進む
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }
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
        // キーボードで選んだときは、傘のボタンに焦点を戻す。投稿を作り直したら、apply が新しい部品に移す
        const byKey = ev.detail === 0;
        const opener = byKey && article.querySelector(':scope > .sf-menu-btn');
        if (opener) opener.focus({ preventScroll: true });
        closeMenus();
        if (byKey) focusNext = { key, until: performance.now() + 1500 };
        fn();
      });
      m.appendChild(b);
    };
    if (result.action !== SF.ACTION.HIDE) {
      item(
        'flag',
        'ネタバレが見えた（この投稿を隠す）',
        () => {
          const marked = ctx.manualHidden.has(info.id); // もう自分で隠してあり、開いて見ていた投稿
          const wasOpen = revealed.delete(key);
          peeking.delete(key); // 5 秒だけ見ているあいだに押したときも、すぐ隠す
          const why = revealedWhy.get(key);
          const seen = viewed.get(key);
          // まずこの画面で隠す（ID が読めない広告や、拡張機能とつながらない画面でも、押したら必ず隠れるように）
          localHidden.add(key);
          rejudgeKey(key);
          const undo = () => {
            if (marked) localHidden.delete(key);
            else unmark(key, info.id);
            // 隠したあとで、もう一度開いていても、押す前に戻す
            if (wasOpen) revealed.add(key);
            else revealed.delete(key);
            if (why) revealedWhy.set(key, why);
            if (seen) viewed.set(key, seen);
            else viewed.delete(key);
            rejudgeKey(key);
          };
          if (marked) return toastUndo('この投稿を隠しました', 'この投稿を元に戻しました', undo); // たたみ直すだけ。報告は、前に隠したときに送ってある
          if (!info.id) return toastUndo('この画面で隠しました（この投稿は、みんなには報告できません）', 'この投稿を元に戻しました', undo);
          send({ type: 'hidePost', id: info.id }).then((r) => {
            if (!r) return toastUndo('この画面で隠しました。みんなへの報告は送れませんでした', 'この投稿を元に戻しました', undo);
            const [text, undone] = canReport()
              ? ['隠しました。ほかの人からも報告が届くと、みんなの画面でも隠れます', 'この投稿を元に戻しました。報告は送っていません']
              : ['この投稿を隠しました', 'この投稿を元に戻しました'];
            toastUndo(text, undone, () => {
              undo();
              return send({ type: 'unhidePost', id: info.id });
            });
          });
        },
        'sf-danger'
      );
    }
    if (info.handle && info.handle !== me) {
      // その人のいまの状態で、1 つだけ出す（2026-12-20 の決定。「登録」と「外す」が同時に出ていて分かりにくかった）
      //   自分で FF14 勢に登録した人 → 「登録を取り消す」
      //   自分で「隠さない人」にした人 → 「隠すように戻す」（始まって画像だけまた隠れている人には、もう一度「隠さない」）
      //   みんなの登録・自動判定で FF14 勢になっている人 → 「隠さない（自分だけ）」
      //   ほかの人 → 「FF14 勢に登録」
      const h = info.handle;
      const trust = SF.trustOf(h, ctx);
      if (ctx.manualAuthors[h] === true) {
        item('undo', `@${h} の登録を取り消す`, online(() => {
          setAuthorNow(h, null);
          toast(`@${h} の登録を取り消しました`);
        }));
      } else if (trust === 2) {
        item('undo', T.trust.back(h), online(() => {
          setTrustedNow(h, false);
          toast(T.trust.backed(h));
        }));
      } else if (trust || SF.authorStatus(h, info.displayName, ctx)) {
        item('closed', T.trust.menu(h), online(() => trustNow(h)));
      } else {
        const was = ctx.manualAuthors[h] === false ? false : null; // 「FF14 をしていない人だ」と報告してあった人なら、取り消したときに報告へ戻す
        item('userPlus', `@${h} を FF14 勢に登録`, online(() => {
          setAuthorNow(h, true);
          toastUndo(`@${h} を FF14 勢に登録しました。この人の投稿を隠します${canReport() ? '。ほかの人からも登録が届くと、みんなのリストに入ります' : ''}`, '取り消しました', () => setAuthorNow(h, was));
        }));
      }
    }
    return m;
  }

  // 人の登録・取り消しを、保存を待たずにこの画面へすぐ反映する（保存とサーバーへの報告はそのあと）
  function setPerson(list, handle, v) {
    ctx[list] = Object.assign({}, ctx[list]);
    if (v === null) delete ctx[list][handle];
    else ctx[list][handle] = v;
  }
  function setAuthorNow(handle, isFF14) {
    setPerson('manualAuthors', handle, isFF14);
    if (isFF14 === true) setPerson('trustedAuthors', handle, null); // 1 人は、登録か「隠さない」のどちらか（background.js と同じ）
    rejudgeSome(new Set([handle]), new Set());
    return send({ type: 'setAuthor', handle, isFF14 });
  }
  // undo は「取り消す」のとき。前から「隠さない人」だったなら、その日付（since）に戻す。ほかの登録には触らない
  function setTrustedNow(handle, on, undo) {
    setPerson('trustedAuthors', handle, on ? Date.now() : (undo && undo.since) || null);
    if (!undo && ctx.manualAuthors[handle] === on) setPerson('manualAuthors', handle, null);
    rejudgeSome(new Set([handle]), new Set());
    return send({ type: 'setTrusted', handle, on, undo });
  }
  // 「この人は隠さない」。みんなのリストに入っている人のときだけ、まちがいの報告（みんなに届く）を、別の一手として出す
  function trustNow(handle, onUndo) {
    const before = ctx.manualAuthors[handle] === true; // 自分で登録していた人なら、取り消したときに登録へ戻す
    const since = ctx.trustedAuthors[handle] || 0; // 始まる前に選んであった人（画像だけ、また隠れていた）なら、前の日付
    const listed = !before && ctx.sharedAuthors.has(handle) && ctx.manualAuthors[handle] !== false && canReport();
    setTrustedNow(handle, true);
    const undo = async () => {
      if (onUndo) onUndo();
      await setTrustedNow(handle, false, { since });
      if (before) await setAuthorNow(handle, true);
    };
    toastUndo(T.trust.toast(handle, ctx.level >= 5), T.trust.undone(handle), undo, listed && [
      [T.notFF14.label, online(() => {
        setAuthorNow(handle, false);
        toastUndo(T.notFF14.toast(handle), T.notFF14.undone, () => setAuthorNow(handle, null));
      })],
    ]);
  }

  // メニューの外を押したら・Esc・スクロールで閉じる（画面に対する位置で出しているため）
  listen(document, 'click', (ev) => {
    if (!(ev.target instanceof Element) || !ev.target.closest('.sf-menu, .sf-menu-btn')) closeMenus();
  });
  listen(window, 'scroll',
    () => {
      if (menuOpen) closeMenus();
    },
    { passive: true, capture: true }
  );
  listen(window, 'resize', () => closeMenus(), { passive: true });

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
        keepRootMarks();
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
  if (document.readyState === 'loading') listen(document, 'DOMContentLoaded', watchTheme);
  else watchTheme(); // 入れた直後に開いているタブへ後から差し込まれたとき

  // ---------- 計測 ----------

  let metricsTimer = null;
  function recordMetrics(result, ms, id) {
    if (incognito) return;
    const d = metricsDelta || (metricsDelta = { judged: 0, totalMs: 0, maxMs: 0, stages: {}, actions: {}, ids: [] });
    d.judged += 1;
    d.totalMs += ms;
    d.maxMs = Math.max(d.maxMs, ms);
    d.stages[result.stage] = (d.stages[result.stage] || 0) + 1;
    d.actions[result.action] = (d.actions[result.action] || 0) + 1;
    if (id && result.action !== SF.ACTION.SHOW) d.ids.push(id); // はじいた投稿（背景が、同じ投稿を二重に数えないように数える）
    // 10 秒ぶんまとめて送る（何もないときはタイマーも動かさない）
    if (!metricsTimer) metricsTimer = setTimeout(flushMetrics, 10000);
  }
  function flushMetrics() {
    clearTimeout(metricsTimer);
    metricsTimer = null;
    if (!metricsDelta) return Promise.resolve();
    const delta = metricsDelta;
    metricsDelta = null;
    return send({ type: 'metrics', delta });
  }

  // ---------- 監視と、まとめて判定する仕組み ----------
  // 監視（MutationObserver）は、届いた変化から判定する投稿を集め、まとめて 1 回で判定する（見た目の読み取りはしない）。
  // 1 回は 8ms まで。残りは次のフレームの描画の前に回す。
  // まだ判定していない投稿は content.css で見えなくしてあるので、判定を待つあいだもネタバレは見えない。
  // タブが隠れているあいだは集めるだけで、戻ったときに判定する。
  // （次のフレームにまとめて回す形も試したが、X が投稿を足した処理と別に書き換えることになり、
  //   見た目の計算と配置のやり直しが 2 割ほど増えたので、その場で処理する形にした）

  const BUDGET_MS = 8;
  const pending = new Set(); // 判定する投稿
  const suggestPending = new Set(); // 判定する検索候補
  const idleQueue = new Set(); // 判定し直す投稿のうち、見えていないもの（手が空いたときに回す）
  const relaxQueue = new Set(); // 判定し直しで、隠していたものを出すことになった投稿
  let flushFrame = 0;
  let flushTimer = 0;
  let postCost = 1; // 1 件の処理にかかる時間（ms・移動平均）
  let idleHandle = 0;

  function scheduleFlush() {
    if (flushFrame || document.hidden) return;
    // 持ち時間はこの処理を始めたときから数える（フレームの始まりの時刻を渡さない）。
    // フレームの始まりから数えると、X が重いフレーム（動画の再生中など）では始める前に 8ms を使い切っていて、
    // 1 件も判定せずに次のフレームへ回し続け、登録しても隠れないままになっていた（2026-12-20 の報告）
    flushFrame = requestAnimationFrame(() => flush());
    // 描画を待つあいだにも、持ち時間ずつ進める。遅い PC では 1 コマに 100ms かかることもあり、コマごとに 1 回だけだと、
    // 速くスクロールしたときに判定が追いつかず、投稿が空白のまま長く残っていた（2026-12-22）。
    // そのあいだにタブが隠れたら何もしない（上の予約が残っているので、戻ったときに続く）
    flushTimer = setTimeout(() => document.hidden || flush(), 0);
  }
  // start: この処理を始めた時刻（監視から呼ぶときは、変化を集めた時間も 8ms に含める）
  function flush(start) {
    if (flushFrame) {
      cancelAnimationFrame(flushFrame);
      clearTimeout(flushTimer);
      flushFrame = 0;
    }
    if (!ctx) return;
    if (typeof start !== 'number') start = performance.now();
    updatePage();
    findMe();
    for (const n of suggestPending) {
      suggestPending.delete(n);
      if (n.isConnected) judgeSuggest(n);
    }
    // 投稿の外の文字を先に見る（判定前の投稿は描かれないが、外の文字は描かれてしまうため）。持ち時間は半分まで
    const more = guard.run(() => performance.now() - start < BUDGET_MS / 2);
    // 次の 1 件で 8ms を超えそうなら、残りは次のフレームに回す（1 件にかかる時間は、これまでの平均の 2 倍で見積もる）
    // どんなに重くても、1 回に少なくとも 1 件は判定する（先へ進まないまま回り続けないように）
    let done = 0;
    for (const a of pending) {
      // もう流れて消えた投稿は、数えずに捨てる。1 件と数えると、遅い PC で速くスクロールしたときに、
      // 消えた投稿を捨てるだけで持ち時間が終わり、画面にある投稿が空白のまま残っていた（2026-12-22）
      if (!a.isConnected) {
        pending.delete(a);
        continue;
      }
      const t = performance.now();
      if (done > 0 && t - start + Math.max(postCost * 2, 0.5) > BUDGET_MS) break;
      done++;
      pending.delete(a);
      process(a);
      postCost = postCost * 0.9 + (performance.now() - t) * 0.1;
    }
    if (pending.size || suggestPending.size || more) scheduleFlush();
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
      listen(document, 'visibilitychange', scheduleIdle, { once: true });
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
        else {
          idleQueue.add(a);
          // 順番が来る前にスクロールで画面に入っても、前の判定のまま（いま登録した語が見えたまま）描かない
          if (ctx.level > 0) delete a.dataset.sfDone;
        }
      }
      scheduleIdle();
    });
  }

  // 一部の投稿者・投稿だけ判定し直す（FF14 勢に入った・外れた、「ネタバレが見えた」を付けた・外した）
  function rejudgeSome(handles, ids) {
    for (const [id, e] of resultCache) {
      if ([e.h, e.qh, e.rb, e.by].some((h) => h && handles.has(h)) || ids.has(id) || (e.qid && ids.has(e.qid))) resultCache.delete(id);
    }
    const q = [];
    const v = (x) => JSON.stringify(String(x)); // 属性の値を CSS の文字列として書く
    for (const h of handles) q.push(`[data-sf-h=${v(h)}]`, `[data-sf-qh=${v(h)}]`, `[data-sf-rb=${v(h)}]`);
    for (const id of ids) q.push(`[data-sf-key=${v(id)}]`, `[data-sf-qid=${v(id)}]`);
    if (!q.length) return;
    document.querySelectorAll(q.join(', ')).forEach((a) => {
      a.dataset.sfGen = '';
      pending.add(a);
    });
    guard.recheck();
    scheduleFlush();
  }

  function scheduleSuggestAll() {
    if (!sel.suggest) return;
    document.querySelectorAll(sel.suggest).forEach((n) => suggestPending.add(n));
  }

  // 判定済みの投稿の中で、変わっても見なくてよいところ（経過時間・操作の行の数字・自分の部品）
  const QUIET = `time, a[id$="-time"], [role="group"], ${OWN}`;
  const isOwn = (n) => n.nodeType === 1 && n.matches(OWN);
  const notOwn = (n) => (n.nodeType === 1 ? !n.matches(OWN) : n.nodeType === 3);
  // node から article までのあいだ（article は含めない）に selector に当たる要素があるか。上の方までは見にいかない
  function within(node, article, selector) {
    for (let n = node; n && n !== article; n = n.parentElement) if (n.matches(selector)) return true;
    return false;
  }
  // タイムラインの 1 行: 投稿 1 件だけを包んでいて、となりに何もない。投稿の外の見張りはいらない（いちばん多いので先に省く）
  function onlyPost(n, list) {
    if (list.length !== 1 || !list[0].matches(sel.article)) return false;
    for (let e = list[0]; e !== n; e = e.parentNode) if (e.previousSibling || e.nextSibling) return false;
    return true;
  }
  let hiddenDirty = false;
  // 裏のタブでも、経過時間といいねの数は変わり続ける。同じ文字が何度も変わるので、見なくてよいと分かったものは覚えておく
  const quietText = new WeakSet();
  // タブの題名は head の中だけなので、別に見張る（下の見張りの中で 1 件ずつ確かめると重い）。
  // 隠れているあいだも見る（裏で開いた投稿の本文が、タブの列に出ている）
  const titleObserver = new MutationObserver(() => ctx && guard.title());
  let headSeen = false;
  const observer = new MutationObserver((records) => {
    if (!ctx) return;
    if (composing.size) tidyCompose();
    L.sweepBars();
    guard.url();
    if (!headSeen && document.head) {
      headSeen = true;
      titleObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
      guard.title();
    }
    // 隠れているあいだは判定しない。戻ったときにまとめて確かめる。
    // 中身が変わった投稿は、それまで描かない（投稿が多いと 1 回では終わらず、前の判定のまま何コマか見えていた）
    if (document.hidden) {
      hiddenDirty = true;
      const near = `time, [role="group"], ${sel.article}`;
      let late = false; // 投稿の中身か、投稿そのものが足された
      for (const r of records) {
        const n = r.target;
        const text = r.type === 'characterData';
        if (text ? quietText.has(n) : !r.addedNodes.length) continue;
        const t = text ? n.parentElement : n;
        const a = t && t.closest(near); // 投稿か、経過時間・いいねの数の、近いほう
        if (!text && (!a || a.matches(sel.article))) late = true;
        if (!a) continue;
        if (a.dataset.sfDone) {
          if ((text || [...r.addedNodes].some(notOwn)) && !within(t, a, QUIET)) delete a.dataset.sfDone;
        } else if (text && !a.matches(sel.article)) quietText.add(n);
      }
      if (late) guard.late();
      return;
    }
    const start = performance.now();
    let any = false;
    const touched = [];
    const add = (a) => {
      pending.add(a);
      touched.push(a);
    };
    const both = sel.suggest ? `${sel.article}, ${sel.suggest}` : sel.article;
    // 同じ場所の変化が続くことが多い（X はタイムラインに何件も続けて足す）ので、どこの変化かは、場所が変わったときだけ調べる
    let at = null;
    let own = false;
    let post = null;
    let box = null;
    for (const r of records) {
      const t = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (!t) continue;
      if (r.type === 'characterData') {
        // 文字だけの変化は、本文・投稿者・カードの中か、検索候補のときだけ（経過時間・いいねの数・「5 秒だけ見る」の数字は飛ばす）
        if (t.closest('time')) continue;
        const a = t.closest(sel.article);
        if (a) {
          if (!a.dataset.sfDone || !within(t, a, QUIET)) {
            add(a);
            any = true;
          }
          continue;
        }
        const sg = sel.suggest && t.closest(sel.suggest);
        if (sg) suggestPending.add(sg);
        else guard.touch(t);
        any = true;
        continue;
      }
      if (t !== at) {
        at = t;
        own = !!t.closest(OWN);
        post = own ? null : t.closest(sel.article);
        box = own || post || !sel.suggest ? null : t.closest(sel.suggest);
      }
      if (own) continue;
      const a = post;
      // 投稿の外で消えただけのもの（流れていった投稿など）は、見なくてよい
      if (!a && !box && !r.addedNodes.length) continue;
      if (![...r.addedNodes, ...r.removedNodes].some(notOwn)) continue;
      if (a) {
        // 判定済みの投稿の中の変化は、本文・投稿者・画像・カードに関わるときだけ（経過時間やいいねの数は飛ばす）
        // （目印に当たらない部品＝アンケートや記事のカードがあとから描かれることもあるので、「見なくてよいところ」以外は見る）
        if (!a.dataset.sfDone || !within(t, a, QUIET)) {
          add(a);
          any = true;
        }
        continue;
      }
      if (box) {
        suggestPending.add(box);
        any = true;
      }
      for (const n of r.addedNodes) {
        if (n.nodeType === 3) {
          guard.touch(t);
          any = true;
          continue;
        }
        if (n.nodeType !== 1 || isOwn(n)) continue;
        if (n.matches(sel.article)) pending.add(n);
        else if (sel.suggest && n.matches(sel.suggest)) suggestPending.add(n);
        else {
          const list = n.firstElementChild ? n.querySelectorAll(both) : [];
          for (const x of list) (x.matches(sel.article) ? pending : suggestPending).add(x);
          if (!onlyPost(n, list)) guard.touch(n);
        }
        any = true;
      }
    }
    // その場で処理する（X が投稿を足したのと同じ流れの中で書き換えるので、描き直しが 1 回で済み、
    // X が投稿の高さを測るのにも間に合う）。8ms を超えるぶんだけ次のフレームに回す。隠れているあいだは控えるだけ
    if (any) flush(start);
    // 次のフレームに回した投稿は、判定するまで描かない（判定済みの投稿に X が画像や本文を足すと、前の判定のまま何コマか見えていた）
    for (const a of touched) if (pending.has(a)) delete a.dataset.sfDone;
  });
  listen(document, 'visibilitychange', () => {
    if (document.hidden || !hiddenDirty || !ctx) return;
    hiddenDirty = false;
    // 隠れているあいだに変わったかもしれないので、いまある投稿を確かめる（中身が同じなら判定はしない）
    document.querySelectorAll(sel.article).forEach((a) => pending.add(a));
    guard.touch(html);
    scheduleSuggestAll();
    flush(); // 次の描画を待たない（待つあいだに、外の文字が見えてしまう）
    // 間に合わなかった分のうち、名前の行の目印を失った投稿は、付け直すまでまるごと隠しておく（目印がないと、引用の枠などが見えるため）
    for (const a of pending) {
      if (a.dataset.sfAction === SF.ACTION.HIDE && a.dataset.sfHead && !a.querySelector('[data-sf-headrow]')) delete a.dataset.sfHead;
    }
  });
  // X は画面の中身を替えてから URL を変えることがある（拡大表示など）。URL だけが変わったときも合わせる
  if (globalThis.navigation) {
    listen(navigation, 'currententrychange', () => {
      if (!ctx) return;
      guard.url();
      scheduleFlush();
    });
  }
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  // 隠した画像のクリックで拡大表示が開かないようにする。
  // リンクの中が画像だけのとき（onlyMedia）はリンクごと止める。カードの題名など、画像の外に文字があるリンクは、画像のところだけ止める
  const pics = () => `${sel.media}, [data-sf-pic]`;
  function onlyMedia(link) {
    if (link.closest(pics())) return true;
    if (!link.querySelector(pics())) return false;
    const w = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim() && !n.parentElement.closest(`${pics()}, .sf-mcover`)) return false;
    return true;
  }
  const blocked = (t, link) => t.closest(`.sf-mcover, ${pics()}`) || (link && onlyMedia(link));
  listen(document, 'click',
    (ev) => {
      const t = ev.target;
      if (!(t instanceof Element)) return;
      const article = t.closest('[data-sf-action="blurMedia"]');
      if (!article || t.closest('.sf-mcover button')) return;
      const link = t.closest('a[href]');
      if (!blocked(t, link && article.contains(link) ? link : null)) return;
      ev.preventDefault();
      ev.stopPropagation();
      // 画像のところを押しただけでは見せない（押しまちがいで見えると取り返しがつかない）。代わりに、押した画像のボタンを示す。
      // キーボード（リンクの上で Enter）なら、ボタンに焦点を移す。マウスでは移さない（続けて Space で下へ送ると、ボタンが押されて見えてしまう）
      const host = t.closest('[data-sf-host]') || (link && link.querySelector('[data-sf-host]'));
      const cover = (host && host.querySelector(':scope > .sf-mcover')) || article.querySelector('.sf-mcover');
      if (!cover) return;
      if (ev.detail === 0) cover.querySelector('.sf-look').focus({ preventScroll: true, focusVisible: true });
      else {
        cover.dataset.sfHint = '1';
        setTimeout(() => delete cover.dataset.sfHint, 1200);
      }
    },
    true
  );
  listen(document, 'auxclick',
    (ev) => {
      const t = ev.target;
      const link = t instanceof Element && t.closest('[data-sf-action="blurMedia"] a[href]');
      if (!link || !blocked(t, link)) return;
      ev.preventDefault();
      ev.stopPropagation();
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
    if (!node || node.closest(`${OWN}, ${D.FIELD}`)) return null;
    return { text, rect: sel.getRangeAt(0).getBoundingClientRect() };
  }

  listen(document, 'mouseup', (ev) => {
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

  listen(document, 'scroll', closeSelection, { passive: true, capture: true });
  listen(document, 'keydown', (e) => {
    if (e.key === 'Escape') {
      closeSelection();
      closeMenus();
    }
  });

  // ---------- 通知 ----------

  // 登録した結果を伝える。8 秒のあいだは取り消せる（みんなに送るのも 8 秒後。仕様 2.16）
  function toastAdded(r) {
    if (!r) return alive() ? toast(T.added.failed()) : lost(T.stale.notAdded);
    if (!r.ok) return toast(T.added.failed(r.error));
    const said = (text) => `${text}${notHiddenNote()}`;
    toast(said(T.added.say(r, SF.CONFIG.DAILY_LIMIT)), {
      ms: r.holdMs || 8000,
      actions: [
        // 人の名前が、たまたまふだんの言葉と同じこともある
        ...(r.common ? [[T.added.share, async () => toastAdded(await send({ type: 'addWordHeld', value: r.word, share: true }))]] : []),
        ...(r.already ? [] : [[T.added.undo, async () => {
          await send({ type: 'removeMyWord', value: r.word, kind: r.kind });
          toast(T.added.undone(r.word));
        }]]),
      ],
    });
  }

  // 登録しても、いまの強さではこの画面で隠れないときは、そう書き添える（「登録したのに隠れない」と迷わないように）
  function notHiddenNote() {
    if (stopped) return '（いまは停止中なので隠しません）';
    return !ctx || ctx.level <= 0 ? '（いまは傘を閉じているので、この画面では隠しません）' : '';
  }

  // 押し間違えても戻せるように、8 秒のあいだ「取り消す」を付けて伝える
  function toastUndo(text, undone, undo, more) {
    toast(text, {
      ms: 8000,
      // この画面ではすぐ元に戻るので、サーバーの返事を待たずに伝える（つながらないときは、背景があとで送り直す）
      actions: [['取り消す', () => {
        undo();
        toast(undone);
      }], ...(more || [])],
    });
  }

  // こちらから知らせるとき（はじめの案内・時間がきた・強さの問い）は、押した結果の通知が消えるのを待つ（「取り消す」を消さないように）
  const calm = async () => {
    while (document.querySelector('.sf-toast')) await new Promise((r) => setTimeout(r, 500));
  };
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
  // 自分で「おすすめ」などのタブを選んだら、読み込み直すまで従う（写真や投稿を開いて戻るたびに、ホームに来たことになるため）
  let choseOther = false;
  const isFollowing = (tab) => /^(フォロー中|Following)$/.test((tab.textContent || '').trim());
  listen(document, 'click',
    (ev) => {
      const tab = ev.isTrusted && lastPath === '/home' && sel.homeTabs && ev.target instanceof Element && ev.target.closest(sel.homeTabs);
      if (tab) choseOther = !isFollowing(tab);
    },
    true
  );
  function updatePage() {
    const path = location.pathname;
    if (path !== lastPath) {
      lastPath = path;
      // 前の画面の投稿に向けたメニューと「ネタバレに追加」を残さない
      closeMenus();
      closeSelection();
      for (const ms of [3000, 12000]) setTimeout(blindCheck, ms);
      followingDone = false;
      followingTries = 0;
      // 真ん中の列の「おすすめユーザー」は、ホームと話題を検索でだけ隠す。人の検索・いいねした人・リスト・ブロック中の一覧も
      // 同じ部品なので、隠さないページではなく、隠すページを並べる（右の列は、どのページでも隠す）
      html.classList.toggle('sf-reco-page', /^\/(home|explore(\/.*)?)$/.test(path));
    }
    openFollowing();
  }

  // 1. ホームを「フォロー中」で開く。ホームに来るたびに一度だけ切り替える（自分で「おすすめ」を押したら、もう切り替えない）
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
    if (followingDone || choseOther || !ctx || ctx.level < 1 || !features.following || lastPath !== '/home' || !sel.homeTabs) return;
    const now = performance.now();
    if (followingTries >= 20) return;
    if (now - followingAt < 1000) return retryFollowing(1000 - (now - followingAt));
    followingTries++;
    followingAt = now;
    const tabs = document.querySelectorAll(sel.homeTabs);
    const tab = [...tabs].find(isFollowing);
    // タブがまだ描かれていないときは、ページが静かになっても 1 秒後にもう一度見る
    if (!tab) return retryFollowing(1000);
    followingDone = true;
    if (tab.getAttribute('aria-selected') !== 'true') tab.click();
  }

  // 2. 投稿する前のネタバレ警告。送るのを止めたり、勝手に書き換えたりはしない
  let composeTimer = null;
  const composeOk = new WeakMap(); // 入力欄 → 「このままでいい」と答えた語
  listen(document, 'input',
    (ev) => {
      const box = ev.target instanceof Element && ev.target.closest(sel.compose ? `${sel.compose}, ${D.LONG}` : D.LONG);
      if (!box) return;
      clearTimeout(composeTimer);
      composeTimer = setTimeout(() => {
        guard.typed();
        checkCompose(box);
      }, 350);
    },
    true
  );
  // 送ったあと X が欄を空にしても、input は起きない。案内を出した欄が空になったら（止めたときも）、案内を片付けて「このままでいい」も忘れる
  // （画面が変わるたびに見るのは、案内を出した欄があるあいだだけ）
  const composing = new Map(); // 案内を出した入力欄 → その案内
  function tidyCompose() {
    for (const [box, n] of composing) {
      if (!stopped && features.compose && box.isConnected && D.written(box).trim()) continue;
      n.remove();
      composeOk.delete(box);
      composing.delete(box);
    }
  }
  // 投稿を書く欄なら、その欄と「ポストする」をまとめている箱。メッセージや検索の欄なら null。
  // 新しい X の投稿欄には目印がないので、いちばん近い「ポストする」「返信」のボタンで見分ける
  const SEND = /^(?:(?:すべて)?ポスト(?:する)?|返信(?:する)?|予約(?:設定|する)?|post(?: all)?|reply|schedule)$/i;
  function composerOf(box) {
    const send = (b) => (SEND.test(b.textContent.trim()) || SEND.test(b.getAttribute('aria-label') || '')) && !b.closest(`nav, header, a, [role="tablist"], ${OWN}`);
    for (const b of document.querySelectorAll('button, [role="button"]')) {
      if (!send(b)) continue;
      let p = b.parentElement;
      while (p && !p.querySelector(D.LONG)) p = p.parentElement;
      // 投稿の中のボタンは、その投稿の中の欄（返信の欄）とだけ組にする。画面ぜんたいに届いたら、その「ポストする」は別の欄のもの
      const post = b.closest(sel.article);
      if (p && p.contains(box) && !(post && !post.contains(p)) && !p.matches('body, html') && !p.querySelector('nav, main, [role="main"], [role="banner"]')) return p;
    }
    return null;
  }
  // 案内を、書く欄のすぐ下に置く。横並びの箱の中などで、欄の下に広く置けないときは、外側へ 1 つずつずらす
  function placeNotice(n, box, area) {
    const label = box.closest('[data-testid$="_label"]');
    let host = label || box.parentElement;
    if (!label && area) {
      n.classList.add('sf-wide');
      while (host.parentElement !== area && area.contains(host.parentElement)) host = host.parentElement;
    }
    for (let i = 0; host && host !== document.body && i < 4; i++, host = host.parentElement) {
      host.insertAdjacentElement('afterend', n);
      const at = n.getBoundingClientRect();
      if (!at.width || (at.width >= 220 && at.top >= box.getBoundingClientRect().bottom - 8)) return; // 大きさが読めない画面では、はじめの場所のまま
    }
  }
  function checkCompose(box) {
    const area = composerOf(box);
    const known = (sel.compose && box.matches(sel.compose)) || (location.pathname.startsWith('/compose/post') && box.closest('[role="dialog"]'));
    if ((!area && !known) || guard.mine()) return;
    const raw = D.written(box);
    let old = composing.get(box);
    if (old && !old.isConnected) old = null; // X が描き直して、消えた
    const text = SF.normalize(raw);
    let hit = null;
    let words = [];
    if (ctx && !stopped && features.compose && text && !SF.hasCare(raw, text)) {
      if ((words = SF.matchWords(text, ctx.spoilerWords, ctx.ignoredWords)).length) hit = 'ネタバレ語';
      else if ((words = SF.matchWords(text, ctx.relatedWords, ctx.ignoredWords, raw)).length) hit = 'FF14の話題の語';
    }
    // 「このままでいい」は、そのとき入っていた語で覚える（1 文字打つたびに聞き直さない）。書き終えて空になったら忘れる
    if (!text) composeOk.delete(box);
    const ok = composeOk.get(box);
    if (!hit || (ok && words.every((w) => ok.has(w)))) {
      if (old) old.remove(); // 欄は覚えておく（送って空になったら、「このままでいい」を忘れるため）
      return;
    }
    if (old && old.dataset.sfHit === hit) return; // 同じ案内を出しているあいだは、作り直さない（読み上げのくり返しを防ぐ）
    const n = old || stopClicks(el('div', 'sf-compose'));
    n.setAttribute('role', 'status');
    n.dataset.sfHit = hit;
    n.textContent = '';
    // 押したときに入っている語（案内を出したあとに、別の語を書き足しているかもしれない）
    const foundNow = () => {
      const now = D.written(box);
      return SF.matchWords(SF.normalize(now), ctx.spoilerWords, ctx.ignoredWords).concat(SF.matchWords(SF.normalize(now), ctx.relatedWords, ctx.ignoredWords, now));
    };
    const add = button('タグを付ける', () => {
      box.focus();
      if (typeof box.value === 'string') box.setSelectionRange(box.value.length, box.value.length);
      else {
        const r = document.createRange();
        r.selectNodeContents(box);
        r.collapse(false);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
      }
      document.execCommand('insertText', false, ' #ネタバレ注意');
      n.remove();
    }, 'primary');
    add.classList.add('sf-small');
    const keep = button('このままでいい', () => {
      composeOk.set(box, new Set(foundNow()));
      n.remove();
      box.focus(); // 続けて書けるように（焦点がページに落ちると、打った字が X のショートカットになる）
    }, 'small');
    n.append(D.disc(icon('logo')), D.words(`${hit}が入っています`, '「#ネタバレ注意」を付けますか？'), D.row([keep, add]));
    if (!old) placeNotice(n, box, area);
    composing.set(box, n);
  }

  // 4. クリアしたら読むリスト。隠した投稿の ID と投稿者だけを手元に控える（サーバーには送らない）
  const laterQueue = new Map();
  let laterTimer = null;
  function rememberForLater(info, result) {
    if (!features.readLater || incognito || !info.id || !info.handle || result.reason === SF.REASON.MANUAL) return;
    if (laterQueue.has(info.id)) return;
    laterQueue.set(info.id, { id: info.id, h: info.handle, r: result.reason });
    clearTimeout(laterTimer);
    laterTimer = setTimeout(() => {
      const items = [...laterQueue.values()];
      laterQueue.clear();
      send({ type: 'readLater', items });
    }, 1000);
  }

  // アーリーアクセスが始まったとき。予約した人には、強くなったことを 1 回だけ伝える（その日に X を開いていなかった人にも）。
  // ゆるめのまま・「ずっと」閉じたままの人には、答えるまで 1 日 1 回だけ聞く。勝手には変えない。
  // 時間で自分からひらく人・始まってから自分で閉じた人には聞かない
  const DAY = 86400000;
  async function askStart() {
    const now = Date.now();
    const start = SF.startTime(config);
    if (!ctx || stopped || document.hidden || now < start || now >= start + 14 * DAY) return;
    const opened = turnNotice; // 「傘をひらきました（強さ）」と、いま伝えているところ
    const booked = () => ctx.level > SF.effectiveLevel(Object.assign({}, state.settings, { startLevel: 0 }), config);
    // 聞く相手なら、傘を閉じているかどうかを返す
    const who = () => {
      const s = state.settings || {};
      const off = SF.umbrellaState(s, config) === 'off';
      return (off ? s.offUntil || s.offAt >= start : ctx.level < 1 || ctx.level >= 3) ? null : { off };
    };
    if (!booked() && !who()) return;
    try {
      const { startAskedAt } = await chrome.storage.local.get('startAskedAt');
      if (startAskedAt === 'done') return;
      if (booked()) {
        await chrome.storage.local.set({ startAskedAt: 'done' });
        await calm();
        if (!opened && booked()) toast(T.turn.raised(SF.levelName(ctx.level)), { ms: 8000 });
        return;
      }
      if (now - (startAskedAt || 0) < DAY) return;
      await chrome.storage.local.set({ startAskedAt: now });
      await calm();
      if (!who()) return; // 待っているあいだに、自分で変えた
      const { off } = who();
      const to = off ? SF.reopenLevel(state.settings, config) : 3;
      toast(off ? T.turn.askOpen : T.turn.askRaise(SF.levelName(ctx.level)), {
        ms: 20000,
        actions: [
          [off ? '傘をひらく' : `「${SF.levelName(to)}」に上げる`, () => chrome.storage.local.set({ settings: SF.changeSettings(state.settings, { level: to }, config) })],
          ['このまま', () => chrome.storage.local.set({ startAskedAt: 'done' })],
        ],
      });
    } catch (e) {
      // 拡張機能を更新した直後などは何もしない
    }
  }

  // 初めて X を開いたときに一度だけ「守っています」と伝える（何も隠れないと動いているか分からないため。仕様 2.20）
  async function introOnce() {
    try {
      const { introSeen } = await chrome.storage.local.get('introSeen');
      if (introSeen || !ctx || ctx.level <= 0) return;
      await chrome.storage.local.set({ introSeen: Date.now() });
      await calm();
      if (ctx.level <= 0) return;
      toast(`${SF.CONFIG.APP_NAME}が守っています（${SF.levelName(ctx.level)}）。ネタバレかもしれない投稿は「ネタバレの可能性があります」とたたんで表示します。`, {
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

  // 拡張機能が更新されると、開いたままのタブでは設定も新しい語も届かなくなる（chrome.* が使えない）。
  // ふつうは背景がすぐに新しい版を差し込み（background.js の onInstalled）、この版はここで足したものを片付けて終わる
  function retire(ev) {
    if (alive()) return ev.preventDefault();
    life.abort();
    observer.disconnect();
    titleObserver.disconnect();
    themeObserver.disconnect();
    [checkTimer, orphanTimer].forEach(clearInterval);
    [meTimer, reloadTimer, loadRetry, turnTimer, verifyTimer, metricsTimer, relatedTimer, laterTimer, toastTimer, followingTimer, composeTimer].forEach(clearTimeout);
    ctx = null;
    guard.stop();
    if (HL) for (const h of Object.values(HL)) h.clear();
    if (dynStyle) dynStyle.remove();
    document.querySelectorAll('[data-sf-done], [data-sf-action]').forEach((a) => {
      cleanup(a);
      for (const k of Object.keys(a.dataset)) if (/^sf[A-Z]/.test(k)) delete a.dataset[k];
    });
    document.querySelectorAll('.sf-toast, .sf-menu, .sf-sel-icon, .sf-stop, .sf-compose').forEach((n) => n.remove());
    html.classList.remove(...[...html.classList].filter((c) => c.startsWith('sf-')));
    delete html.dataset.sfPalette;
  }
  listen(document, 'sf-takeover', retire);
  // 新しい版が来ないまま 8 秒たったとき（拡張機能を無効にした・消した、差し込めなかった）は、黙って守っているふりをせず、
  // 読み込み直しを案内する。「あとで」は 10 分だけ下げる
  let deadSince = 0;
  let quietUntil = 0;
  const orphanTimer = setInterval(() => {
    if (alive()) return;
    const now = Date.now();
    deadSince = deadSince || now;
    if (now - deadSince < 8000 || now < quietUntil || (notice && notice.why === 'stale')) return;
    showNotice('stale', T.stale.msg(SF.CONFIG.APP_NAME), [
      [T.stale.reload, () => location.reload()],
      [T.stale.later, () => (quietUntil = Date.now() + 10 * 60 * 1000)],
    ]);
  }, 5000);

  loadState().then(() => setTimeout(() => introOnce().then(askStart), 1500));
  checkNow();
})();
