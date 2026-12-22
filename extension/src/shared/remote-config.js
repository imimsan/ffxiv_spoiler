// 遠隔設定（仕様 2.15）。サーバーから届くのはデータだけ。届いた値は型と範囲を確かめ、外れたものは同梱の初期値を使う。
(function (root) {
  const SF = root.SF || (root.SF = {});

  // 同梱の初期値（サーバーに届かないとき・一度も取得していないときに使う）
  const DEFAULT_CONFIG = Object.freeze({
    checkSeconds: 60, // X を表示している間、版番号を確かめる間隔
    idleSyncMinutes: 15, // X を開いていないときの同期間隔
    defaultLevel: 3, // 新規の人の初期レベル（自分で選んだ人は上書きしない）
    autoAuthorAction: 'blurMedia', // 自動判定の候補: 'blurMedia'（画像をぼかす）| 'none'
    autoRelatedPosts: 3, // 関連語つき投稿をこの回数したら自動判定の候補
    worlds: [
      'aegis', 'atomos', 'carbuncle', 'garuda', 'gungnir', 'kujata', 'tonberry', 'typhon',
      'alexander', 'bahamut', 'durandal', 'fenrir', 'ifrit', 'ridill', 'tiamat', 'ultima',
      'anima', 'asura', 'chocobo', 'hades', 'ixion', 'masamune', 'pandaemonium', 'titan',
      'belias', 'mandragora', 'ramuh', 'shinryu', 'unicorn', 'valefor', 'yojimbo', 'zeromus',
    ],
    // X の画面の目印。2026 年 11 月から、data-testid のない新しい X の画面が順に配られている
    // （人によって旧・新どちらかが出る）ので、両方の目印を並べる（2026-12-20「隠れない」の報告）。
    //   新: 投稿は article（引用は投稿の中の article）、本文は id が「-text」で終わる要素や
    //       div[dir=auto].whitespace-pre-wrap、投稿者は id が「-author」で終わる要素や .x-middot-group、
    //       画像・動画は id が「-attachments」で終わる要素
    selectors: Object.freeze({
      article: 'article[data-testid="tweet"], article:not([data-testid]):not(article article)',
      text: '[data-testid="tweetText"], [id$="-text"], div[dir="auto"].whitespace-pre-wrap',
      user: '[data-testid="User-Name"], [id$="-author"], .x-middot-group',
      media:
        '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="card.layoutLarge.media"], [data-testid="card.layoutSmall.media"], [id$="-attachments"]',
      card: '[data-testid="card.wrapper"]',
      // 検索欄の候補 1 行ずつ（仕様 2.16）
      suggest:
        '[id^="typeaheadDropdown-"] [role="option"], [data-testid="typeaheadResult"], [data-testid="typeaheadRecentSearchesItem"]',
      trends:
        '[aria-label="タイムライン: トレンド"], [aria-label="Timeline: Trending now"], [aria-label="タイムライン: 話題を検索"], [aria-label="Timeline: Explore"], [data-testid="trend"]',
      // ホーム上部の「おすすめ」「フォロー中」タブ（仕様 2.21）
      homeTabs: '[data-testid="primaryColumn"] [role="tablist"] [role="tab"]',
      // 投稿を書く欄（仕様 2.21）
      compose:
        '[data-testid^="tweetTextarea_"][contenteditable="true"], [contenteditable="true"][aria-label="いまどうしてる？"], [contenteditable="true"][aria-label="What\'s happening?"]',
      // 判定の届かない「おすすめユーザー」などの枠。ホームと話題を検索でだけ隠す（仕様 2.21）
      recommend:
        '[data-testid="sidebarColumn"] aside:has([data-testid="UserCell"]), [data-testid="cellInnerDiv"]:has([data-testid="UserCell"])',
    }),
    releaseDate: '2027-02-23T00:00:00+09:00', // 発売日（日数の表示に使う。仕様 2.21）
    reviewDays: Object.freeze([7, 14, 21]), // 強さを見直す案内を出す節目（発売から何日目か。自動ではゆるめない）
    endDate: '2027-03-23T00:00:00+09:00', // 発売日 2027-02-23 の 1 か月後
    disabled: false, // 緊急停止
    disabledMessage: '',
  });

  const int = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : undefined);

  // セレクターとして使えるか（DOM がない環境では長さだけ見る）
  function validSelector(s) {
    if (typeof s !== 'string' || !s || s.length > 500) return false;
    if (typeof document === 'undefined') return true;
    try {
      document.createDocumentFragment().querySelector(s);
      return true;
    } catch (e) {
      return false;
    }
  }

  /** サーバーから届いた設定を、同梱の初期値に重ねて安全な形にする */
  function sanitizeConfig(raw) {
    const d = DEFAULT_CONFIG;
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const pick = (v, fallback) => (v === undefined ? fallback : v);
    const sel = {};
    const rs = r.selectors && typeof r.selectors === 'object' ? r.selectors : {};
    for (const k of Object.keys(d.selectors)) sel[k] = validSelector(rs[k]) ? rs[k] : d.selectors[k];
    const endOk = typeof r.endDate === 'string' && !Number.isNaN(Date.parse(r.endDate));
    const relOk = typeof r.releaseDate === 'string' && !Number.isNaN(Date.parse(r.releaseDate));
    const daysOk = Array.isArray(r.reviewDays) && r.reviewDays.length <= 10 && r.reviewDays.every((n) => int(n, 1, 365) !== undefined);
    return {
      checkSeconds: pick(int(r.checkSeconds, 30, 3600), d.checkSeconds),
      idleSyncMinutes: pick(int(r.idleSyncMinutes, 1, 1440), d.idleSyncMinutes),
      defaultLevel: pick(int(r.defaultLevel, 0, 5), d.defaultLevel),
      autoAuthorAction: ['blurMedia', 'none'].includes(r.autoAuthorAction) ? r.autoAuthorAction : d.autoAuthorAction,
      autoRelatedPosts: pick(int(r.autoRelatedPosts, 1, 100), d.autoRelatedPosts),
      worlds:
        Array.isArray(r.worlds) && r.worlds.length <= 200 && r.worlds.every((w) => typeof w === 'string' && /^[a-z]{2,20}$/.test(w))
          ? r.worlds.slice()
          : d.worlds.slice(),
      selectors: sel,
      endDate: endOk ? r.endDate : d.endDate,
      releaseDate: relOk ? r.releaseDate : d.releaseDate,
      reviewDays: (daysOk ? r.reviewDays : d.reviewDays).slice().sort((a, b) => a - b),
      disabled: r.disabled === true,
      disabledMessage: typeof r.disabledMessage === 'string' ? r.disabledMessage.slice(0, 200) : '',
    };
  }

  /** 実際に使うレベル。自分で選んでいなければ遠隔設定の初期レベル */
  function effectiveLevel(settings, config) {
    if (settings && settings.levelChosen && Number.isInteger(settings.level)) return settings.level;
    return (config || DEFAULT_CONFIG).defaultLevel;
  }

  /** 止まっているか。戻り値: null（動いている）| { reason: 'ended' | 'disabled', message } */
  function stopState(config, now = Date.now()) {
    const c = config || DEFAULT_CONFIG;
    if (c.disabled) return { reason: 'disabled', message: c.disabledMessage || '' };
    // 遠隔の終了日が読めなくても、同梱の終了日で止まる
    const end = Date.parse(c.endDate);
    const fallbackEnd = Date.parse(DEFAULT_CONFIG.endDate);
    if (now >= (Number.isNaN(end) ? fallbackEnd : end)) return { reason: 'ended', message: '' };
    return null;
  }

  /** 発売から何日目か（発売日を 1 日目）と、終了まであと何日か。発売前は day が 0 以下 */
  function dayInfo(config, now = Date.now()) {
    const c = config || DEFAULT_CONFIG;
    const DAY = 86400000;
    const rel = Date.parse(c.releaseDate);
    const end = Date.parse(c.endDate);
    return {
      day: Number.isNaN(rel) ? null : Math.floor((now - rel) / DAY) + 1,
      left: Number.isNaN(end) ? null : Math.max(0, Math.ceil((end - now) / DAY)),
    };
  }

  /** いま案内すべき節目（まだ閉じていない、いちばん新しい節目）。なければ null */
  function dueReview(config, settings, now = Date.now()) {
    const { day } = dayInfo(config, now);
    if (day === null || day < 1) return null;
    const seen = (settings && settings.reviewSeen) || 0;
    const due = (config || DEFAULT_CONFIG).reviewDays.filter((n) => n <= day && n > seen);
    return due.length ? due[due.length - 1] : null;
  }

  SF.dayInfo = dayInfo;
  SF.dueReview = dueReview;
  SF.DEFAULT_CONFIG = DEFAULT_CONFIG;
  SF.sanitizeConfig = sanitizeConfig;
  SF.effectiveLevel = effectiveLevel;
  SF.stopState = stopState;
  SF.STOP_TEXT = {
    ended: '提供期間が終わったため、停止しました。ご利用ありがとうございました。',
    disabled: '開発者が一時的に停止しています。この間はネタバレを隠しません。',
  };
})(globalThis);
