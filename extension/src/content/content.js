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
  const resultCache = new Map(); // 投稿 ID → 判定結果（手元のみ・ページ内）
  const revealed = new Set(); // 「表示する」を押した投稿（再読み込みまで表示したまま）
  const revealedWhy = new Map(); // 開いた投稿 → 隠していた理由（「もう知っている」用）
  // 一度見た（「表示する」か「5 秒だけ見る」を押した）隠した投稿 → 隠した理由。
  // 「隠す必要なかった」「間違った語」は、中身を見てから出す（見る前には判断できないため）
  const viewed = new Map();
  const feedbackDone = new Set();
  const peeking = new Map(); // 「5 秒だけ見る」中の投稿 → 戻す時刻
  const PEEK_MS = 5000;
  const counted = new Set(); // 計測で数えた投稿（同じ投稿の再描画を二重に数えない）
  const relatedSent = new Set();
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

  async function loadState() {
    const s = await chrome.storage.local.get(STATE_KEYS);
    config = SF.sanitizeConfig(s.remoteConfig && s.remoteConfig.body);
    sel = usingFallbackSelectors ? SF.DEFAULT_CONFIG.selectors : config.selectors;
    applyDynamicCss();
    const stop = SF.stopState(config);
    const shared = s.shared || {};
    const my = SF.decode(s.myWords, []);
    // 同梱の初期リストは、配布リストをまだ取得していないときだけ使う
    // （サーバーは同じ初期リストを開発者登録として持つので、開発者の取り消しが効くようにする）
    const init = shared.version ? { spoiler: '', related: '', authors: '' } : SF.INITIAL_LISTS;
    const words = (kind, ...lists) =>
      [...new Set([].concat(...lists, my.filter((w) => w.kind === kind).map((w) => w.v)))].filter(Boolean);
    authorStats = s.authorStats || {};
    // 便利機能（仕様 2.21）。設定ページでそれぞれ切れる。既定はすべてオン
    features = Object.assign({ following: true, compose: true, readLater: true, recommend: true }, (s.settings && s.settings.features) || {});
    stopped = !!stop;
    // 色（ライト・ダーク・パステルブルー・パステルピンク）。設定ページとポップアップで選ぶ
    const palette = s.settings && s.settings.palette;
    const pal = ['light', 'dark', 'blue', 'pink'].includes(palette) ? palette : 'blue';
    // 同じ値でも書くとページ全体の見た目の計算がやり直しになるので、変わったときだけ書く
    if (html.dataset.sfPalette !== pal) html.dataset.sfPalette = pal;
    ctx = {
      // 緊急停止中・終了後は何もしない（仕様 2.15）
      level: stop ? 0 : SF.effectiveLevel(s.settings, config),
      spoilerWords: words('spoiler', SF.decode(init.spoiler, []), SF.decode(shared.spoiler, [])),
      relatedWords: words('related', SF.decode(init.related, []), SF.decode(shared.related, [])),
      // 「間違った語」と「もう知っている語」は、この端末では使わない
      ignoredWords: new Set([].concat(SF.decode(s.ignoredWords, []), SF.decode(s.knownWords, []).map((w) => w.v))),
      sharedAuthors: new Set([].concat(SF.decode(init.authors, []), SF.decode(shared.authors, []))),
      manualAuthors: s.manualAuthors || {},
      manualHidden: new Set(s.manualHidden || []),
      relatedPostCount: (h) => (authorStats[h] ? authorStats[h].length : 0),
      worlds: config.worlds,
      autoRelatedPosts: config.autoRelatedPosts,
      autoAuthorAction: config.autoAuthorAction,
      cache: resultCache,
    };
    gen += 1;
    resultCache.clear();
    html.classList.toggle('sf-on', ctx.level > 0);
    html.classList.toggle('sf-hide-trends', ctx.level >= 1);
    html.classList.toggle('sf-hide-reco', ctx.level >= 1 && features.recommend);
    updatePage();
    detectTheme();
    showStopBanner(stop);
    scheduleChecks();
    scanAll();
    scanSuggest();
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
      `html.sf-on :is(${sel.article}):not([data-sf-done]) { filter: blur(16px) !important; pointer-events: none !important; }`,
      `html.sf-hide-trends :is(${sel.trends}) { display: none !important; }`,
      `html.sf-hide-reco.sf-reco-page :is(${sel.recommend}) { display: none !important; }`,
      `[data-sf-action="blurMedia"] :is(${sel.media}) { position: relative; overflow: hidden; }`,
      `[data-sf-action="blurMedia"] :is(${sel.media})::after { content: ""; position: absolute; inset: 0; z-index: 5; backdrop-filter: blur(32px) saturate(0.7); -webkit-backdrop-filter: blur(32px) saturate(0.7); background: rgba(127, 127, 127, 0.25); }`,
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
  setInterval(verifySelectors, 3000);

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
  function scheduleChecks() {
    clearInterval(checkTimer);
    if (SF.stopState(config) && SF.stopState(config).reason === 'ended') return;
    checkTimer = setInterval(checkNow, config.checkSeconds * 1000);
  }
  document.addEventListener('visibilitychange', checkNow);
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
      const need = config.autoRelatedPosts;
      const crossed = Object.keys(next).some((h) => (next[h] || []).length >= need && (authorStats[h] || []).length < need);
      authorStats = next;
      if (!crossed) return;
    }
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(loadState, 200);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'added') toastAdded(msg.result);
  });

  // ---------- 判定と適用 ----------

  function textKey(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return 'noid:' + h;
  }

  function cleanup(article) {
    article.querySelectorAll(':scope > .sf-ph, :scope > .sf-mediabar, :scope > .sf-revealbar, :scope > .sf-menu-btn, :scope > .sf-menu').forEach((n) =>
      n.remove()
    );
    delete article.dataset.sfAction;
    delete article.dataset.sfBar;
  }

  function process(article) {
    if (!ctx) return;
    const info = SF.extract(article, sel);
    const key = info.id || textKey(info.text);
    // 本文や画像があとから描かれることがあるので、中身が変わったら判定し直す
    const sig = textKey([info.text, info.hasMedia, info.handle, info.quotedHandle, info.quotedId].join('|'));
    if (article.dataset.sfKey === key && article.dataset.sfSig === sig && article.dataset.sfGen === String(gen)) return;
    if (info.id) {
      const cached = resultCache.get(info.id);
      if (cached && cached.sig !== sig) resultCache.delete(info.id);
    }
    // X は表示の部品を使い回すので、別の投稿になっていたら作り直す
    cleanup(article);
    article.dataset.sfKey = key;
    article.dataset.sfSig = sig;
    article.dataset.sfGen = String(gen);

    if (peeking.has(key) || revealed.has(key)) {
      apply(article, { action: SF.ACTION.SHOW, stage: 'revealed' }, info, key);
      const bar = peeking.has(key) ? peekBar(article, key) : knownBar(article, key);
      if (bar) {
        article.appendChild(bar);
        article.dataset.sfBar = '1';
      }
      return;
    }
    const t0 = performance.now();
    const result = SF.judge(info, ctx);
    const ms = performance.now() - t0;
    if (info.id && result.stage !== 'cache' && result.stage !== 'off') {
      resultCache.set(info.id, { action: result.action, reason: result.reason, matched: result.matched, sig });
    }
    if (result.stage !== 'off' && !counted.has(key)) {
      counted.add(key);
      recordMetrics(result, ms);
    }
    if (result.related && info.handle && info.id && !relatedSent.has(info.id)) {
      relatedSent.add(info.id);
      send({ type: 'relatedPost', handle: info.handle, id: info.id });
    }
    apply(article, result, info, key);
  }

  // ツールバーのアイコンに「このページで隠した数」を出す
  const hiddenKeys = new Set();
  let badgeTimer = null;
  function updateBadge(key, action) {
    const before = hiddenKeys.size;
    if (action === SF.ACTION.SHOW) hiddenKeys.delete(key);
    else hiddenKeys.add(key);
    if (hiddenKeys.size === before) return;
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(() => send({ type: 'badge', count: hiddenKeys.size }), 400);
  }

  function apply(article, result, info, key) {
    article.dataset.sfAction = result.action;
    updateBadge(key, result.action);
    if (result.action === SF.ACTION.HIDE) {
      article.appendChild(placeholder(article, result, info, key));
      rememberForLater(info, result);
    } else if (result.action === SF.ACTION.BLUR_MEDIA) {
      // X（React）が管理する要素の内側には差し込まず、article の末尾に足す
      article.appendChild(mediaBar(article, result, info, key));
      article.dataset.sfBar = '1';
    }
    if (ctx.level > 0 && result.stage !== 'off') article.appendChild(menuButton(article, info, key, result));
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

  function peekBar(article, key) {
    const bar = stopClicks(el('div', 'sf-revealbar'));
    bar.setAttribute('role', 'status');
    const msg = el('span', 'sf-msg');
    const tick = () => {
      const left = Math.max(0, Math.ceil((peeking.get(key) - Date.now()) / 1000));
      msg.textContent = `あと ${left} 秒で隠します`;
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

  // 開いた投稿に「隠した語はもう知っている」を出す。押すとその語をこの端末でだけ使わない（サーバーには送らない）
  function knownBar(article, key) {
    const why = revealedWhy.get(key);
    const fb = feedbackButtons(article, key, 'small');
    if (!why && !fb.length) return null;
    const v = viewed.get(key);
    const reason = (why || (v && v.result) || {}).reason;
    const bar = stopClicks(el('div', 'sf-revealbar'));
    bar.appendChild(el('span', 'sf-msg', `${SF.REASON_LABEL[reason] || ''}で隠していました`));
    if (why) {
      bar.appendChild(
        button('隠した語はもう知っている', async () => {
          revealedWhy.delete(key);
          await send({ type: 'markKnown', words: why.matched });
          toast('この語はこの端末で使わないようにしました（設定ページで戻せます）');
        }, 'small')
      );
    }
    bar.append(...fb);
    bar.appendChild(
      button('隠す', () => {
        revealed.delete(key);
        revealedWhy.delete(key);
        rejudgeKey(key);
      }, 'small')
    );
    return bar;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  function button(label, onClick, variant) {
    const b = el('button', 'sf-btn' + (variant ? ' sf-' + variant : ''), label);
    b.type = 'button';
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
    path.setAttribute('d', ICONS[name]);
    svg.appendChild(path);
    return svg;
  }

  // 「FF14 勢」が理由のとき、その理由になった投稿者（本人か引用元）
  function blamedAuthor(info) {
    if (SF.authorStatus(info.handle, info.displayName, ctx)) return info.handle;
    if (SF.authorStatus(info.quotedHandle, info.quotedDisplayName, ctx)) return info.quotedHandle;
    return null;
  }

  // 「隠す必要なかった」で FF14 勢が理由だったとき: その人を自分の対象からすぐ外し、共有には「間違い」を送る
  function notFF14Button(article, info, key, variant, onDone) {
    const handle = blamedAuthor(info);
    if (!handle) return null;
    return button(
      `@${handle} は FF14 勢ではない`,
      async () => {
        send({ type: 'reportOverhide' });
        if (onDone) onDone();
        else revealed.add(key);
        await send({ type: 'setAuthor', handle, isFF14: false });
        toast(`@${handle} を FF14 勢から外しました。報告ありがとうございます`);
      },
      variant
    );
  }

  function placeholder(article, result, info, key) {
    const ph = stopClicks(el('div', 'sf-ph'));
    ph.setAttribute('role', 'note');
    const ic = el('div', 'sf-ph-icon');
    ic.appendChild(icon('eyeOff'));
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

  // 見たあとに出す報告のボタン: 「隠す必要なかった」「@… は FF14 勢ではない」「間違った語」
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
    const out = [
      button('隠す必要なかった', () => {
        send({ type: 'reportOverhide' });
        done();
        toast('報告しました。ありがとうございます');
      }, variant),
    ];
    if (result.reason === SF.REASON.AUTHOR && info) {
      const b = notFF14Button(article, info, key, variant, done);
      if (b) out.push(b);
    }
    if (result.reason === SF.REASON.SPOILER && result.matched && result.matched.length) {
      out.push(
        button('間違った語', () => {
          if (!confirm('この投稿を隠した語を「間違い」として報告し、この端末では使わないようにします。よろしいですか？')) return;
          send({ type: 'reportWrong', words: result.matched });
          done();
          toast('「間違った語」として報告しました');
        }, variant)
      );
    }
    return out;
  }

  function mediaBar(article, result, info, key) {
    const bar = stopClicks(el('div', 'sf-mediabar'));
    bar.appendChild(icon('image'));
    bar.appendChild(el('span', 'sf-msg', `画像・動画をぼかしています（${SF.REASON_LABEL[result.reason] || ''}）`));
    if (result.reason === SF.REASON.AUTHOR) {
      const b = notFF14Button(article, info, key, 'small');
      if (b) bar.appendChild(b);
    }
    bar.appendChild(button('5 秒だけ見る', () => peek(article, key, result, info), 'small'));
    bar.appendChild(button('表示する', () => reveal(article, key, result, info), 'small'));
    return bar;
  }

  function closeMenus(except) {
    document.querySelectorAll('.sf-menu').forEach((m) => {
      if (m !== except) {
        const b = m.parentElement && m.parentElement.querySelector(':scope > .sf-menu-btn');
        if (b) b.setAttribute('aria-expanded', 'false');
        m.remove();
      }
    });
  }

  function menuButton(article, info, key, result) {
    const b = stopClicks(el('button', 'sf-menu-btn'));
    b.type = 'button';
    b.title = SF.CONFIG.APP_NAME;
    b.setAttribute('aria-label', `${SF.CONFIG.APP_NAME}のメニュー`);
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.appendChild(icon('umbrella'));
    b.addEventListener('click', (ev) => {
      ev.preventDefault();
      const open = article.querySelector(':scope > .sf-menu');
      closeMenus();
      if (open) return;
      const m = menu(article, info, key, result);
      article.appendChild(m);
      // 上に開くと画面の上端（固定ヘッダー）に隠れるときは下に開く
      if (m.getBoundingClientRect().top < 70) m.classList.add('sf-menu-down');
      b.setAttribute('aria-expanded', 'true');
      const first = m.querySelector('button');
      if (first) first.focus({ preventScroll: true });
    });
    return b;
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
          toast('この投稿を隠しました。ネタバレの語を選択して登録すると、ほかの人も守れます');
        },
        'sf-danger'
      );
    }
    if (info.handle) {
      const manual = ctx.manualAuthors[info.handle];
      if (manual !== true) {
        item('userPlus', `@${info.handle} を FF14 勢に登録`, async () => {
          const r = await send({ type: 'setAuthor', handle: info.handle, isFF14: true });
          toast(`FF14 勢に登録しました${countText(r)}`);
        });
      }
      if (manual !== false) {
        item('userMinus', `@${info.handle} は FF14 勢ではない`, async () => {
          await send({ type: 'setAuthor', handle: info.handle, isFF14: false });
          toast('FF14 勢ではないと登録しました');
        });
      }
      if (manual === true || manual === false) {
        item('undo', `@${info.handle} の登録を取り消す`, async () => {
          await send({ type: 'setAuthor', handle: info.handle, isFF14: null });
          toast('登録を取り消しました');
        });
      }
    }
    return m;
  }

  // メニューの外を押したら・Esc で閉じる
  document.addEventListener('click', (ev) => {
    if (!(ev.target instanceof Element) || !ev.target.closest('.sf-menu, .sf-menu-btn')) closeMenus();
  });

  // ---------- X のテーマ（背景色）に合わせる ----------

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
  setInterval(detectTheme, 3000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', detectTheme);
  else detectTheme(); // 入れた直後に開いているタブへ後から差し込まれたとき

  // ---------- 計測 ----------

  function recordMetrics(result, ms) {
    const d = metricsDelta || (metricsDelta = { judged: 0, totalMs: 0, maxMs: 0, stages: {}, actions: {} });
    d.judged += 1;
    d.totalMs += ms;
    d.maxMs = Math.max(d.maxMs, ms);
    d.stages[result.stage] = (d.stages[result.stage] || 0) + 1;
    d.actions[result.action] = (d.actions[result.action] || 0) + 1;
  }

  setInterval(() => {
    if (!metricsDelta) return;
    const delta = metricsDelta;
    metricsDelta = null;
    send({ type: 'metrics', delta });
  }, 10000);

  // ---------- 監視 ----------

  function scanAll() {
    document.querySelectorAll(sel.article).forEach(process);
  }

  // MutationObserver はページの描画前に動くので、判定前の投稿が一瞬見えることはない
  // 自分で足した部品（案内・帯・メニュー・通知など）。ここが変わっても判定し直さない
  const OWN = '.sf-ph, .sf-mediabar, .sf-revealbar, .sf-menu-btn, .sf-menu, .sf-sel-icon, .sf-pop, .sf-toast, .sf-stop, .sf-compose, style[data-sf]';
  const isOwn = (n) => n.nodeType === 1 && n.matches(OWN);
  const observer = new MutationObserver((records) => {
    if (!ctx) return;
    const targets = new Set();
    const suggests = new Set();
    for (const r of records) {
      const t = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (!t || t.closest(OWN)) continue; // 「5 秒だけ見る」の数字が変わったときなど
      // 自分で足した・外した部品だけの変化は飛ばす
      if (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(isOwn)) continue;
      const a = t && t.closest && t.closest(sel.article);
      if (a) targets.add(a);
      const sg = sel.suggest && t && t.closest && t.closest(sel.suggest);
      if (sg) suggests.add(sg);
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1 || isOwn(n)) continue;
        if (n.matches(sel.article)) targets.add(n);
        else if (n.firstElementChild) n.querySelectorAll(sel.article).forEach((x) => targets.add(x));
        if (sel.suggest && n.firstElementChild !== undefined) scanSuggest(n);
      }
    }
    targets.forEach(process);
    suggests.forEach(judgeSuggest);
    if (ctx) updatePage();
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

  const KIND_LABEL = { spoiler: '確定語', related: '関連語' };

  function toastAdded(r) {
    if (!r) return toast('登録できませんでした（拡張機能を再読み込みしてください）');
    if (!r.ok) {
      const msg = { too_short: '3 文字以上を選んでください', too_long: '長すぎます' }[r.error] || '登録できませんでした';
      return toast(msg);
    }
    if (r.error === 'rate_limited') return toast('今日の送信上限に達したため、この端末だけに登録しました');
    if (r.held) return toastHeld(r.word, r.kind, r.holdMs);
    if (r.queued) return toast('ネタバレ語に追加しました（サーバーにはあとで送ります）');
    toast('ネタバレ語に追加しました' + countText(r));
  }

  // 追加の直後 8 秒は、手元で取り消し・関連語への変更ができる（送信は 8 秒後。仕様 2.16）
  function toastHeld(word, kind, ms) {
    const other = kind === 'spoiler' ? 'related' : 'spoiler';
    toast(`「${word}」を${KIND_LABEL[kind]}に追加しました`, {
      ms: ms || 8000,
      actions: [
        [`${KIND_LABEL[other]}にする`, async () => {
          await send({ type: 'changeHeld', value: word, kind: other });
          toastHeld(word, other, ms);
        }],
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

  function scanSuggest(root) {
    if (!ctx || !sel.suggest) return;
    const scope = root && root.querySelectorAll ? root : document;
    const nodes = [];
    if (scope.matches && scope.matches(sel.suggest)) nodes.push(scope);
    scope.querySelectorAll(sel.suggest).forEach((n) => nodes.push(n));
    for (const n of nodes) judgeSuggest(n);
  }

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
      // フォロー・フォロワーの一覧は「おすすめユーザー」と同じ部品なので、そこでは隠さない
      const list = /^\/[^/]+\/(followers|following|verified_followers|followers_you_follow|creator-subscriptions)/.test(path) || path.startsWith('/i/connect_people');
      html.classList.toggle('sf-reco-page', !list);
    }
    openFollowing();
  }

  // 1. ホームを「フォロー中」で開く。ホームに来るたびに一度だけ切り替える（そのあと自分で「おすすめ」を押したら従う）
  function openFollowing() {
    if (followingDone || !ctx || ctx.level < 1 || !features.following || lastPath !== '/home' || !sel.homeTabs) return;
    const tabs = document.querySelectorAll(sel.homeTabs);
    if (!tabs.length) return;
    const tab = [...tabs].find((t) => /^(フォロー中|Following)$/.test((t.textContent || '').trim()));
    if (!tab) return;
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
      if (SF.findWords(text, ctx.spoilerWords, ctx.ignoredWords).length) hit = '確定語';
      else if (SF.findWords(text, ctx.relatedWords, ctx.ignoredWords).length) hit = 'FF14 関連語';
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
