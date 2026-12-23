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
        '[aria-label="タイムライン: トレンド"], [aria-label="Timeline: Trending now"], [aria-label="タイムライン: 話題を検索"], [aria-label="Timeline: Explore"], [data-testid="trend"], ' +
        // 右の列の箱ごと（中身だけ消すと、空の枠が残る）。「今日のニュース」はトレンドと同じ話題の見出しなので、一緒に隠す。
        // :has() は重いので、場所の条件（:is(… *)）を先に書く。後に書くと、タイムラインのすべての div で :has() が動き、スタイルの計算が 3〜6 倍になる
        'div:is([data-testid="sidebarColumn"] *):has(> [data-testid="news_sidebar"], > section [data-testid="trend"]), ' +
        // 新しい X: 右の列の箱と、話題を検索の 1 行ずつ
        'section:is(aside *):has(a[href^="/i/trending/"], a[href*="src=trend_click"]), li[data-index] [role="link"]:is([data-href^="/i/trending/"], [data-href^="/search?"])',
      // ホーム上部の「おすすめ」「フォロー中」タブ（仕様 2.21）。新しい X には primaryColumn の目印がない。どのタブかは、文字で見分ける
      homeTabs: '[role="tablist"] [role="tab"]',
      // 投稿を書く欄（仕様 2.21）。新しい X では、目印のない textarea。ここに当たらなくても、「ポストする」のボタンと組になっている欄は、content.js が見つける
      compose:
        '[data-testid^="tweetTextarea_"][contenteditable="true"], :is(textarea, [contenteditable="true"]):is([aria-label="いまどうしてる？"], [placeholder="いまどうしてる？"], [aria-label="返信をポスト"], [placeholder="返信をポスト"], [aria-label^="What"][aria-label$="s happening?"], [aria-label="Post your reply"])',
      // 判定の届かない「おすすめユーザー」などの枠。ホームと話題を検索でだけ隠す（仕様 2.21）
      // 新しい X には目印がないので、枠の「さらに表示」の行き先で見分ける
      recommend:
        '[data-testid="sidebarColumn"] aside:has([data-testid="UserCell"]), [data-testid="cellInnerDiv"]:has([data-testid="UserCell"]), section:is(aside *):has(a[href^="/i/connect_people"]), li[data-index]:has(a[href^="/i/connect_people"])',
      // 自分のプロフィールへのリンク（左の列）。自分の投稿を隠さないために、行き先の ID だけを見る
      me: '[data-testid="AppTabBar_Profile_Link"], nav a[aria-label="プロフィール"], nav a[aria-label="Profile"]',
    }),
    // アーリーアクセスの日。ネタバレが出はじめる日として、予約（この日からひらく・強くする）と日数の表示に使う。
    // 始まるのは 18 時ごろだが、朝からファイルを読み解く人が出るので、その日の 0 時から守る
    earlyAccessDate: '2027-02-19T00:00:00+09:00',
    releaseDate: '2027-02-23T00:00:00+09:00', // 発売日（日数の表示に使う。仕様 2.21）
    reviewDays: Object.freeze([7, 14, 21]), // 強さを見直す案内を出す節目（発売から何日目か。自動ではゆるめない）
    endDate: '2027-03-23T00:00:00+09:00', // 発売日 2027-02-23 の 1 か月後
    disabled: false, // 緊急停止
    disabledMessage: '',
  });

  const int = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : undefined);

  // 目印が閉じているか。「[a="b」や「a /*」は querySelector を通るのに、続けて書いた CSS（content.js の applyDynamicCss）をまるごと飲み込む
  function closed(s) {
    const rest = s.replace(/\\[^]/g, '').replace(/"[^"\n]*"|'[^'\n]*'/g, '');
    if (/["'{}\\]|\/\*/.test(rest)) return false;
    const open = [];
    for (const c of rest) {
      if (c === '(' || c === '[') open.push(c);
      else if ((c === ')' || c === ']') && open.pop() !== (c === ')' ? '(' : '[')) return false;
    }
    return !open.length;
  }

  // セレクターとして使えるか（DOM がない環境では、長さと閉じ忘れだけ見る）
  function validSelector(s) {
    if (typeof s !== 'string' || !s || s.length > 500 || !closed(s)) return false;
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
    const date = (k) => (typeof r[k] === 'string' && !Number.isNaN(Date.parse(r[k])) ? r[k] : d[k]);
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
      endDate: date('endDate'),
      earlyAccessDate: date('earlyAccessDate'),
      releaseDate: date('releaseDate'),
      reviewDays: (daysOk ? r.reviewDays : d.reviewDays).slice().sort((a, b) => a - b),
      disabled: r.disabled === true,
      disabledMessage: typeof r.disabledMessage === 'string' ? r.disabledMessage.slice(0, 200) : '',
    };
  }

  // ---- 時間がきたら変わる強さ ----
  // 保存するのは本人が決めたこと（いつまで閉じるか・予約）だけにして、いまの強さはそのつど時刻から求める。
  // ブラウザーを閉じていた・機械が眠っていた・別の画面が開いていた、のどの場合でも同じ答えになり、書き込みも重ならない。
  //   offUntil:   閉じておく終わり。時刻（ミリ秒）か 'start'（アーリーアクセスの日）。なければ、自分からはひらかない
  //   lastLevel:  閉じる前の強さ。ひらくときに戻す
  //   startLevel: 予約。アーリーアクセスの日から、この強さまで上げる（弱めることはない）

  const startTime = (config) => Date.parse((config || DEFAULT_CONFIG).earlyAccessDate);
  const validLevel = (v) => (Number.isInteger(v) && v >= 1 && v <= 5 ? v : 0);

  /** 閉じた傘がひらく時刻（ミリ秒）。自分からはひらかないなら null */
  function reopenTime(settings, config) {
    const until = settings && settings.offUntil;
    if (until === 'start') return startTime(config);
    return Number.isFinite(until) ? until : null;
  }

  /** ひらいたときの強さ（閉じる前の強さ。わからなければ標準）。閉じているあいだに予約の日が来ていたら、予約した強さまで上げる */
  function reopenLevel(settings, config, now = Date.now()) {
    const level = validLevel(settings && settings.lastLevel) || validLevel((config || DEFAULT_CONFIG).defaultLevel) || DEFAULT_CONFIG.defaultLevel;
    return now >= startTime(config) ? Math.max(level, validLevel(settings && settings.startLevel)) : level;
  }

  /** 実際に使うレベル。自分で選んでいなければ遠隔設定の初期レベル */
  function effectiveLevel(settings, config, now = Date.now()) {
    const s = settings || {};
    const chosen = s.levelChosen && Number.isInteger(s.level);
    let level = chosen ? s.level : (config || DEFAULT_CONFIG).defaultLevel;
    if (chosen && level === 0) {
      const at = reopenTime(s, config);
      // 閉じた時刻が「これから」になっている = 時計が戻った。長く閉じたままにせず、ひらく（迷ったら隠すほうへ）
      const clockBack = Number.isFinite(s.offUntil) && s.offAt > now + 60000;
      if (!clockBack && (at === null || now < at)) return 0;
      level = reopenLevel(s, config, now);
    }
    return now >= startTime(config) ? Math.max(level, validLevel(s.startLevel)) : level;
  }

  /** 次に、強さや動き（提供の終わりを含む）が自分から変わる時刻。なければ null */
  function nextTurn(settings, config, now = Date.now()) {
    if (stopState(config, now)) return null;
    const s = settings || {};
    const times = [Date.parse((config || DEFAULT_CONFIG).endDate)];
    if (s.levelChosen && s.level === 0) times.push(reopenTime(s, config));
    times.push(startTime(config)); // 予約した人は強くなり、していない人には強さを聞く（content.js の askStart）
    const next = times.filter((t) => Number.isFinite(t) && t > now);
    return next.length ? Math.min(...next) : null;
  }

  /** 傘の状態: 'on'（守っている）| 'off'（閉じている）| 'cleared'（クリアした）| 'stopped'（緊急停止・提供の終わり） */
  function umbrellaState(settings, config, now = Date.now()) {
    const on = effectiveLevel(settings, config, now) > 0;
    // クリアした人は、停止中でも「クリアした」のまま（控えた投稿を読めるように）。
    // 始まる前にクリアした人はいない（以前の版は、閉じるたびに clearedAt を付けていた）
    if (!on && settings && settings.clearedAt >= startTime(config)) return 'cleared';
    if (stopState(config, now)) return 'stopped';
    return on ? 'on' : 'off';
  }

  /**
   * 設定の変え方を 1 か所にまとめる（ポップアップ・設定ページ・ようこそで共通）。
   * 強さを選んだら levelChosen を付け、以後は遠隔設定の初期レベルで上書きしない。閉じた・ひらいたの記録もここで付ける
   */
  function changeSettings(settings, patch, config, now = Date.now()) {
    const next = Object.assign({}, settings, patch);
    if (!('level' in patch)) return next;
    const was = effectiveLevel(settings, config, now);
    next.levelChosen = true;
    // 前に閉じたときの記録は、選び直したら終わり
    for (const k of ['offAt', 'offUntil', 'clearedAt']) if (!(k in patch)) delete next[k];
    if (next.level === 0) {
      if (!('offAt' in patch)) next.offAt = now;
      if (was > 0) next.lastLevel = was; // ひらくときに戻す強さ
    }
    // その日が来たあとの予約は、もう使い終わり（残すと、あとで弱めたときに上げ直してしまう）
    if (now >= startTime(config) && !('startLevel' in patch)) delete next.startLevel;
    return next;
  }

  /** 緊急停止中か。戻り値: null（動いている）| { reason: 'disabled', message } */
  function stopState(config) {
    const c = config || DEFAULT_CONFIG;
    return c.disabled ? { reason: 'disabled', message: c.disabledMessage || '' } : null;
  }

  /**
   * 語の配布が終わったか。終わっても傘は勝手に閉じない: まだ遊んでいる人の画面を、予告なく全部見せないため、
   * 最後に受け取った語で隠し続ける。止めるのは、受け取りと送信だけ
   */
  function ended(config, now = Date.now()) {
    const end = Date.parse((config || DEFAULT_CONFIG).endDate);
    // 遠隔の終了日が読めなくても、同梱の終了日で終わる
    return now >= (Number.isNaN(end) ? Date.parse(DEFAULT_CONFIG.endDate) : end);
  }

  /** 発売から何日目か（発売日を 1 日目）、終了まであと何日か、アーリーアクセスまであと何日か。発売前は day が 0 以下 */
  function dayInfo(config, now = Date.now()) {
    const c = config || DEFAULT_CONFIG;
    const DAY = 86400000;
    const rel = Date.parse(c.releaseDate);
    const end = Date.parse(c.endDate);
    const start = startTime(c);
    return {
      day: Number.isNaN(rel) ? null : Math.floor((now - rel) / DAY) + 1,
      left: Number.isNaN(end) ? null : Math.max(0, Math.ceil((end - now) / DAY)),
      // アーリーアクセスの日まであと何日か（前の日は 1、その日からは 0）
      early: Number.isNaN(start) ? null : Math.max(0, Math.ceil((start - now) / DAY)),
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

  // アーリーアクセスの何日前から、「がっちり」の予約をすすめるか
  const OFFER_DAYS = 14;
  /**
   * 「アーリーアクセスの日から強くする」予約を、いますすめる強さ。すすめないなら null。
   *   ゆるめている人（1・2）には、いつでも「ふつう」（始まるころには、ゆるめたことを忘れているため）
   *   ふつうの人（3・4）には、2 週間前から「がっちり」（出てすぐは、まだだれも登録していないネタバレが流れるため）
   * startAsked: 案内を閉じた強さ。続けて同じ強さはすすめない
   */
  function startOffer(settings, config, now = Date.now()) {
    const s = settings || {};
    const { early } = dayInfo(config, now);
    const level = effectiveLevel(s, config, now);
    // いまの強さ以下の予約は、もう意味がない（ゆるめの人が「ふつう」を予約したあと、自分で「ふつう」にした）
    if (!early || umbrellaState(s, config, now) !== 'on' || validLevel(s.startLevel) > level) return null;
    const offer = level < 3 ? 3 : level < 5 && early <= OFFER_DAYS ? 5 : null;
    return offer === s.startAsked ? null : offer;
  }

  SF.dayInfo = dayInfo;
  SF.dueReview = dueReview;
  SF.DEFAULT_CONFIG = DEFAULT_CONFIG;
  SF.sanitizeConfig = sanitizeConfig;
  SF.effectiveLevel = effectiveLevel;
  SF.reopenTime = reopenTime;
  SF.reopenLevel = reopenLevel;
  SF.nextTurn = nextTurn;
  SF.changeSettings = changeSettings;
  SF.umbrellaState = umbrellaState;
  SF.startTime = startTime;
  SF.startOffer = startOffer;
  SF.stopState = stopState;
  SF.ended = ended;
  SF.STOP_TEXT = {
    ended: '語の配布は終わりました。最後に受け取った語で、このまま守り続けます。',
    disabled: '開発者が一時的に停止しています。この間はネタバレを隠しません。',
  };
})(globalThis);
