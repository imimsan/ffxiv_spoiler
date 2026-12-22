// 判定ロジック（仕様 2.3 / 2.6 / 2.7 / 5.3）。DOM に触らない純粋な関数だけを置く。
(function (root) {
  const SF = root.SF || (root.SF = {});

  // 結果の種類
  const ACTION = Object.freeze({ HIDE: 'hide', BLUR_MEDIA: 'blurMedia', SHOW: 'show' });
  // 隠した理由（画面に出す言葉は content/texts.js。語そのものは出さない。仕様 2.8）
  const REASON = Object.freeze({
    SPOILER: 'spoiler', // 確定語
    RELATED: 'related', // FF14 関連語
    AUTHOR: 'author', // FF14 勢
    MEDIA_ALL: 'mediaAll', // レベル 5: すべての画像
    MANUAL: 'manual', // 「ネタバレが見えた」で手動で隠した
    REPORTED: 'reported', // みんなが「ネタバレが見えた」と報告した投稿（2026-12-20 追加）
    QUOTE: 'quote', // 引用元・リポスト元が隠し対象
    CARE: 'care', // 書き手が付けた「#ネタバレ注意」などの配慮タグ（仕様 2.21）
  });
  // 配慮タグ（正規化済みの形）。配布リストが育つ前の数日を、書き手の善意で補う。
  // 「#ネタバレなし」は「#ネタバレ」までしか重ならないので当たらない
  const CARE_TAGS = Object.freeze(['ネタバレ注意', '#ネタバレアリ', '#ネタバレ有', '#ネタバレ含']);

  // 「@ワールド名」の形のときだけ当てる（Titan などの一般語で誤爆しないため）。ワールド名は遠隔設定で変えられる
  let worldCache = { key: null, re: null };
  function worldRe(worlds) {
    const list = worlds || (SF.DEFAULT_CONFIG && SF.DEFAULT_CONFIG.worlds) || [];
    const key = list.join('|');
    if (worldCache.key !== key) {
      // ワールド名は英小文字だけ（遠隔設定の検証済み）なので、そのまま並べてよい
      worldCache = { key, re: key ? new RegExp('@(' + key + ')', 'i') : null };
    }
    return worldCache.re;
  }

  // 関連語つき投稿をこの回数したら FF14 勢の候補（仕様 5.3。遠隔設定で変えられる）
  const AUTO_RELATED_POSTS = 3;

  // 語の一覧ごとに、先頭の 2 文字（1 文字の語は 1 文字）で引ける索引を 1 回だけ作る（一覧が変わったら作り直す）。
  // 本文を 1 回なめるだけで、どの語が入っているかがわかる。先頭 1 文字だけだと、カタカナの語が多い一覧では
  // 同じ文字で始まる語が何百もあり、本文のその文字ごとに全部を試すことになるため 2 文字にする
  const matchers = new WeakMap();
  function matcherFor(words) {
    let m = matchers.get(words);
    if (!m) {
      m = { one: new Map(), two: new Map() };
      for (const w of words) {
        if (!w) continue;
        const map = w.length === 1 ? m.one : m.two;
        const k = w.length === 1 ? w : w.slice(0, 2);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(w);
      }
      matchers.set(words, m);
    }
    return m;
  }

  function findWords(text, words, ignored) {
    const hits = [];
    if (!text || !words) return hits;
    if (!Array.isArray(words) || words.length < 8) {
      for (const w of words) {
        if (w && text.includes(w) && !(ignored && ignored.has(w))) hits.push(w);
      }
      return hits;
    }
    const m = matcherFor(words);
    const found = new Set();
    const hasOne = m.one.size > 0;
    for (let i = 0; i < text.length; i++) {
      if (hasOne) {
        const one = m.one.get(text[i]);
        if (one) for (const w of one) found.add(w);
      }
      const list = m.two.get(text.slice(i, i + 2));
      if (!list) continue;
      for (const w of list) if (!found.has(w) && text.startsWith(w, i)) found.add(w);
    }
    if (!found.size) return hits;
    // 一覧の順に返す（これまでと同じ順）
    for (const w of words) if (found.has(w) && !(ignored && ignored.has(w))) hits.push(w);
    return hits;
  }

  // ---------- 書き方のゆれ（この端末の中だけ。サーバーに送る形 SF.normalize は変えない） ----------
  //   見えない文字・記号・絵文字を取る:            ヴァ・ルド / ヴ/ァ/ル/ド / ヴァ🔥ルド / ゼロ幅の空白
  //   濁点が別の字になっているものをまとめる:      う゛ぁるど
  //   小さいかなを大きいかなに、ヴァ行をバ行に:    ミルシエ / バルド
  //   伸ばす字（ー 〜 ― -）と重ねた母音は 1 つに:  ゼ〜ン / ゼーーン / ヴァァァルド
  const SMALL = 'ァィゥェォッャュョヮヵヶ';
  const LARGE = 'アイウエオツヤユヨワカケ';
  const VA = { ヴア: 'バ', ヴイ: 'ビ', ヴエ: 'ベ', ヴオ: 'ボ', ヴ: 'ブ' };
  function fold(s) {
    return s
      .normalize('NFC')
      .replace(/(?<=[ァ-ヶー])[〜~\u2010-\u2015\u2212-]+/gu, 'ー')
      .replace(/(?<=\d)\.(?=\d)|[。、「」『』【】〈〉《》()[\]{}!?,;:]|([\p{Cf}\p{P}\p{S}\p{Extended_Pictographic}\uFE00-\uFE0F])/gu, (m, noise) => (noise ? '' : m))
      .replace(/[ァィゥェォッャュョヮヵヶ]/g, (c) => LARGE[SMALL.indexOf(c)])
      .replace(/ー+/g, 'ー')
      .replace(/([アイウエオ])\1+/g, '$1')
      .replace(/ヴ[アイエオ]?/g, (m) => VA[m]);
  }
  const folded = new WeakMap(); // 語の一覧 → { list: そろえた語, back: そろえた語 → 元の語 }
  function foldedFor(words) {
    let f = folded.get(words);
    if (!f) {
      f = { list: [], back: new Map() };
      for (const w of words) {
        const k = w && fold(w);
        // そろえると短くなりすぎる語は使わない（隠しすぎを防ぐ）
        if (!k || [...k].length < 3 || f.back.has(k)) continue;
        f.back.set(k, w);
        f.list.push(k);
      }
      folded.set(words, f);
    }
    return f;
  }
  // まずそのままの形で探し、なければ、ゆれをそろえた形で探す。戻り値は元の語
  function matchWords(text, words, ignored) {
    const exact = findWords(text, words, ignored);
    if (exact.length || !text || !words || !words.length) return exact;
    const f = foldedFor(words);
    const t = fold(text);
    let hits = findWords(t, f.list);
    if (!hits.length && t.includes('ー')) hits = findWords(t.replace(/ー/g, ''), f.list);
    if (!hits.length) return maskedWords(text, words).filter((w) => !(ignored && ignored.has(w)));
    return hits.map((k) => f.back.get(k)).filter((w) => !(ignored && ignored.has(w)));
  }
  // 1 文字だけの伏せ字（ヴァ○ド・ヴ*ルド）: 4 文字以上の語で、残りの字がぜんぶ同じ位置で合うときだけ当てる。
  // 語を総当たりしない: 伏せた字が 3 文字目より後なら頭の 2 文字、頭の 2 文字のどちらかなら 3・4 文字目で候補をしぼる
  const MASK = /[○●◯〇◎*×✕✖□■]/g;
  const MASK_MAX = 12; // 1 件の投稿で見る伏せ字の数の上限（○ を並べた投稿で重くならないように）
  const maskIndex = new WeakMap();
  function maskIndexFor(words) {
    let m = maskIndex.get(words);
    if (!m) {
      m = { head: new Map(), tail: new Map(), max: 0 };
      const add = (map, k, w) => (map.has(k) ? map.get(k).push(w) : map.set(k, [w]));
      for (const w of words) {
        if (!w || w.length < 4) continue;
        add(m.head, w.slice(0, 2), w);
        add(m.tail, w.slice(2, 4), w);
        m.max = Math.max(m.max, w.length);
      }
      maskIndex.set(words, m);
    }
    return m;
  }
  function maskedWords(text, words) {
    const hits = [];
    let seen = 0;
    for (const m of text.matchAll(MASK)) {
      if (++seen > MASK_MAX) break;
      const ix = maskIndexFor(words);
      const at = m.index;
      const fits = (w, from) => {
        const k = at - from;
        if (k >= w.length || from + w.length > text.length) return false;
        for (let i = 0; i < w.length; i++) if (i !== k && text[from + i] !== w[i]) return false;
        return true;
      };
      for (let from = Math.max(0, at - ix.max + 1); from <= at; from++) {
        const list = at - from >= 2 ? ix.head.get(text.slice(from, from + 2)) : ix.tail.get(text.slice(from + 2, from + 4));
        if (list) for (const w of list) if (!hits.includes(w) && fits(w, from)) hits.push(w);
      }
    }
    return hits;
  }

  // 投稿者が FF14 勢かどうか。手動登録 > 共有・初期リスト > 自動判定（仕様 2.7）
  // 戻り値: 'manual'（自分で登録した）| 'confirmed'（共有・初期リストで確定）| 'auto'（自動判定の候補）| null
  function authorStatus(handle, displayName, ctx) {
    if (!handle) return null;
    const h = String(handle).toLowerCase();
    const manual = ctx.manualAuthors && ctx.manualAuthors[h];
    if (manual === true) return 'manual';
    if (manual === false) return null;
    if (ctx.sharedAuthors && ctx.sharedAuthors.has(h)) return 'confirmed';
    return isAutoCandidate(h, displayName, ctx) ? 'auto' : null;
  }

  function isFF14Author(handle, displayName, ctx) {
    return authorStatus(handle, displayName, ctx) !== null;
  }

  function isAutoCandidate(handle, displayName, ctx) {
    const name = SF.normalize(displayName || '');
    const re = worldRe(ctx.worlds);
    if (re && re.test(name)) return true;
    if (findWords(name + '|' + handle, ctx.relatedWords, ctx.ignoredWords).length > 0) return true;
    const count = ctx.relatedPostCount ? ctx.relatedPostCount(handle) : 0;
    return count >= (ctx.autoRelatedPosts || AUTO_RELATED_POSTS);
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
    // みんなが「ネタバレが見えた」と報告した投稿（そろったものだけ配られる）。どの強さでも隠す。引用・リポストも
    if (ctx.sharedHidden) {
      if (info.id && ctx.sharedHidden.has(info.id)) return { action: ACTION.HIDE, reason: REASON.REPORTED, stage: 'cache' };
      if (info.quotedId && ctx.sharedHidden.has(info.quotedId)) return { action: ACTION.HIDE, reason: REASON.QUOTE, stage: 'cache' };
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

    // 2. キーワード・ハッシュタグ（部分一致）。書き手の配慮タグはレベル 1 から隠す
    if (ctx.careTags !== false && findWords(info.text, CARE_TAGS, ctx.ignoredWords).length > 0) {
      return { action: ACTION.HIDE, reason: REASON.CARE, stage: 'keyword' };
    }
    const matched = matchWords(info.text, ctx.spoilerWords, ctx.ignoredWords);
    if (matched.length > 0) {
      return { action: ACTION.HIDE, reason: REASON.SPOILER, stage: 'keyword', matched };
    }
    const relatedMatched = matchWords(info.text, ctx.relatedWords, ctx.ignoredWords);
    const related = relatedMatched.length > 0;
    if (related && level >= 2) {
      return { action: ACTION.HIDE, reason: REASON.RELATED, stage: 'keyword', related, matched: relatedMatched };
    }

    // 3. 投稿者判定
    // 自分で登録した FF14 勢は、オフ以外のどのレベルでも投稿を丸ごと隠す（登録した人には登録がそのまま効くように）
    const st = [
      authorStatus(info.handle, info.displayName, ctx),
      authorStatus(info.quotedHandle, info.quotedDisplayName, ctx),
      authorStatus(info.repostedBy, '', ctx), // リポストした人（その人が流した投稿なので、本人の投稿と同じに扱う）
    ];
    if (st.includes('manual')) {
      return { action: ACTION.HIDE, reason: REASON.AUTHOR, stage: 'author', related };
    }
    // 共有・初期リストで確定した FF14 勢は、レベル 3 は画像・動画だけ、レベル 4 から丸ごと隠す。
    // 自動判定の候補は画像・動画を隠すまでにとどめる（誤判定の影響を小さくするため）
    if (level >= 3) {
      const confirmed = st.includes('confirmed');
      if (confirmed && level >= 4) {
        return { action: ACTION.HIDE, reason: REASON.AUTHOR, stage: 'author', related };
      }
      const autoBlur = ctx.autoAuthorAction !== 'none' && st.includes('auto');
      if ((confirmed || autoBlur) && info.hasMedia) {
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
  SF.CARE_TAGS = CARE_TAGS;
  SF.AUTO_RELATED_POSTS = AUTO_RELATED_POSTS;
  SF.findWords = findWords;
  SF.matchWords = matchWords;
  SF.fold = fold;
  SF.isFF14Author = isFF14Author;
  SF.authorStatus = authorStatus;
  SF.judge = judge;
})(globalThis);
