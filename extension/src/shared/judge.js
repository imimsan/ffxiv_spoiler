// 判定ロジック（仕様 2.3 / 2.6 / 2.7 / 5.3）。DOM に触らない純粋な関数だけを置く。
(function (root) {
  const SF = root.SF || (root.SF = {});

  // 結果の種類
  const ACTION = Object.freeze({ HIDE: 'hide', BLUR_MEDIA: 'blurMedia', SHOW: 'show' });
  // 隠した理由（画面には語そのものは出さない。仕様 2.8）
  const REASON = Object.freeze({
    SPOILER: 'spoiler', // 確定語
    RELATED: 'related', // FF14 関連語
    AUTHOR: 'author', // FF14 勢
    MEDIA_ALL: 'mediaAll', // レベル 5: すべての画像
    MANUAL: 'manual', // 「ネタバレが見えた」で手動で隠した
    QUOTE: 'quote', // 引用元・リポスト元が隠し対象
  });
  const REASON_LABEL = {
    spoiler: '確定語',
    related: 'FF14 関連語',
    author: 'FF14 勢',
    mediaAll: 'すべての画像をぼかす設定',
    manual: '手動で隠した投稿',
    quote: '引用元がネタバレの可能性あり',
  };

  // 日本 DC のワールド名（表示名「名前@Tiamat」などを拾う。仕様 5.3）
  const WORLDS = [
    // Elemental
    'aegis', 'atomos', 'carbuncle', 'garuda', 'gungnir', 'kujata', 'tonberry', 'typhon',
    // Gaia
    'alexander', 'bahamut', 'durandal', 'fenrir', 'ifrit', 'ridill', 'tiamat', 'ultima',
    // Mana
    'anima', 'asura', 'chocobo', 'hades', 'ixion', 'masamune', 'pandaemonium', 'titan',
    // Meteor
    'belias', 'mandragora', 'ramuh', 'shinryu', 'unicorn', 'valefor', 'yojimbo', 'zeromus',
  ];
  // 「@ワールド名」の形のときだけ当てる（Titan などの一般語で誤爆しないため）
  const WORLD_RE = new RegExp('@(' + WORLDS.join('|') + ')', 'i');

  // 関連語つき投稿をこの回数したら FF14 勢の候補（仕様 5.3）
  const AUTO_RELATED_POSTS = 3;

  function findWords(text, words, ignored) {
    const hits = [];
    if (!text || !words) return hits;
    for (const w of words) {
      if (w && text.includes(w) && !(ignored && ignored.has(w))) hits.push(w);
    }
    return hits;
  }

  // 投稿者が FF14 勢かどうか。手動登録 > 共有・初期リスト > 自動判定（仕様 2.7）
  // 戻り値: 'confirmed'（手動・共有で確定）| 'auto'（自動判定の候補）| null
  function authorStatus(handle, displayName, ctx) {
    if (!handle) return null;
    const h = String(handle).toLowerCase();
    const manual = ctx.manualAuthors && ctx.manualAuthors[h];
    if (manual === true) return 'confirmed';
    if (manual === false) return null;
    if (ctx.sharedAuthors && ctx.sharedAuthors.has(h)) return 'confirmed';
    return isAutoCandidate(h, displayName, ctx) ? 'auto' : null;
  }

  function isFF14Author(handle, displayName, ctx) {
    return authorStatus(handle, displayName, ctx) !== null;
  }

  function isAutoCandidate(handle, displayName, ctx) {
    const name = SF.normalize(displayName || '');
    if (WORLD_RE.test(name)) return true;
    if (findWords(name + '|' + handle, ctx.relatedWords, ctx.ignoredWords).length > 0) return true;
    const count = ctx.relatedPostCount ? ctx.relatedPostCount(handle) : 0;
    return count >= AUTO_RELATED_POSTS;
  }

  /**
   * 1 件の投稿を判定する。
   * info: extract が返す { id, quotedId, text(正規化済み), handle, displayName, quotedHandle, quotedDisplayName, hasMedia }
   * ctx: { level, spoilerWords, relatedWords, ignoredWords:Set, sharedAuthors:Set, manualAuthors:{},
   *        manualHidden:Set, cache:Map, relatedPostCount:fn }
   * 戻り値: { action, reason, stage, matched, related }
   *   stage は決まった段階（計測用）: 'off' | 'cache' | 'keyword' | 'author' | 'end'
   *   matched は当たった確定語（画面には出さない。「間違った語」報告に使う）
   */
  function judge(info, ctx) {
    const level = ctx.level | 0;
    if (level <= 0) return { action: ACTION.SHOW, stage: 'off' };

    // 1. キャッシュ（手元のみ）。引用元・リポスト元の ID も見る
    if (info.id && ctx.manualHidden && ctx.manualHidden.has(info.id)) {
      return { action: ACTION.HIDE, reason: REASON.MANUAL, stage: 'cache' };
    }
    if (ctx.cache) {
      if (info.id && ctx.cache.has(info.id)) {
        return Object.assign({}, ctx.cache.get(info.id), { stage: 'cache' });
      }
      if (info.quotedId) {
        if (ctx.manualHidden && ctx.manualHidden.has(info.quotedId)) {
          return { action: ACTION.HIDE, reason: REASON.QUOTE, stage: 'cache' };
        }
        const q = ctx.cache.get(info.quotedId);
        if (q && q.action === ACTION.HIDE) {
          return { action: ACTION.HIDE, reason: REASON.QUOTE, stage: 'cache' };
        }
      }
    }

    // 2. キーワード・ハッシュタグ（部分一致）
    const matched = findWords(info.text, ctx.spoilerWords, ctx.ignoredWords);
    if (matched.length > 0) {
      return { action: ACTION.HIDE, reason: REASON.SPOILER, stage: 'keyword', matched };
    }
    const related = findWords(info.text, ctx.relatedWords, ctx.ignoredWords).length > 0;
    if (related && level >= 2) {
      return { action: ACTION.HIDE, reason: REASON.RELATED, stage: 'keyword', related };
    }

    // 3. 投稿者判定（フィルターレベルに従う）
    // 投稿を丸ごと隠す（レベル 4）のは、手動・共有で確定した FF14 勢だけ。
    // 自動判定の候補は画像・動画のぼかしまでにとどめる（誤判定の影響を小さくするため）
    if (level >= 3) {
      const st = [
        authorStatus(info.handle, info.displayName, ctx),
        authorStatus(info.quotedHandle, info.quotedDisplayName, ctx),
      ];
      const confirmed = st.includes('confirmed');
      if (confirmed && level >= 4) {
        return { action: ACTION.HIDE, reason: REASON.AUTHOR, stage: 'author', related };
      }
      if ((confirmed || st.includes('auto')) && info.hasMedia) {
        return { action: ACTION.BLUR_MEDIA, reason: REASON.AUTHOR, stage: 'author', related };
      }
    }
    if (level >= 5 && info.hasMedia) {
      return { action: ACTION.BLUR_MEDIA, reason: REASON.MEDIA_ALL, stage: 'author', related };
    }
    return { action: ACTION.SHOW, stage: 'end', related };
  }

  SF.ACTION = ACTION;
  SF.REASON = REASON;
  SF.REASON_LABEL = REASON_LABEL;
  SF.WORLDS = WORLDS;
  SF.AUTO_RELATED_POSTS = AUTO_RELATED_POSTS;
  SF.findWords = findWords;
  SF.isFF14Author = isFF14Author;
  SF.authorStatus = authorStatus;
  SF.judge = judge;
})(globalThis);
