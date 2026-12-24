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

  // 「@ワールド名」の形のときだけ当てる（Titan などの一般語で誤爆しないため）。ワールド名は遠隔設定で変えられる
  let worldCache = { key: null, re: null };
  function worldRe(worlds) {
    const list = worlds || (SF.DEFAULT_CONFIG && SF.DEFAULT_CONFIG.worlds) || [];
    const key = list.join('|');
    if (worldCache.key !== key) {
      // ワールド名は英小文字だけ（遠隔設定の検証済み）なので、そのまま並べてよい
      worldCache = { key, re: key ? new RegExp('@\\s*(' + key + ')', 'gi') : null };
    }
    return worldCache.re;
  }
  // 「@animate」「@Ultimate」のように、別の英単語の頭がワールド名と同じだけのものは数えない（「@Tiamat鯖」「@TitanEU」は数える）
  function onWorld(name, worlds) {
    const re = worldRe(worlds);
    const s = SF.nfkc(name || '');
    // 「@animate@Tiamat」のように、先に一般語の @ があることもあるので、ぜんぶ見る
    return !!re && [...s.matchAll(re)].some((m) => {
      const end = m.index + m[0].length;
      return !/[a-z]/.test(s[end] || '') && !/^[A-Z]{2}$/.test(s.slice(end - 1, end + 1));
    });
  }

  // 関連語つき投稿をこの回数したら FF14 勢の候補（仕様 5.3。遠隔設定で変えられる）
  const AUTO_RELATED_POSTS = 3;

  // 語の一覧ごとに、先頭の 2 文字（1 文字の語は 1 文字）で引ける索引を 1 回だけ作る（一覧が変わったら作り直す）。
  // 本文を 1 回なめるだけで、どの語が入っているかがわかる。先頭 1 文字だけだと、カタカナの語が多い一覧では
  // 同じ文字で始まる語が何百もあり、本文のその文字ごとに全部を試すことになるため 2 文字にする
  const matchers = new WeakMap();
  // 2 文字の並びを 0〜65535 の番号にする。ちがう並びが同じ番号になってもよい（そのあと文字で確かめる）
  const pair = (a, b) => ((a * 257) ^ b) & 0xffff;
  function matcherFor(words) {
    let m = matchers.get(words);
    if (!m) {
      m = { one: new Map(), two: new Map(), seen: new Uint8Array(0x10000) };
      for (const w of words) {
        if (!w) continue;
        if (w.length > 1) m.seen[pair(w.charCodeAt(0), w.charCodeAt(1))] = 1;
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
      // ほとんどの位置はここで終わる（文字列を切り出さないので速い）
      if (!m.seen[pair(text.charCodeAt(i), text.charCodeAt(i + 1))]) continue;
      const list = m.two.get(text.slice(i, i + 2));
      if (!list) continue;
      for (const w of list) if (!found.has(w) && text.startsWith(w, i)) found.add(w);
    }
    if (!found.size) return hits;
    // 一覧の順に返す（これまでと同じ順）
    for (const w of words) if (found.has(w) && !(ignored && ignored.has(w))) hits.push(w);
    return hits;
  }

  // ---------- 書き方のゆれ（このパソコンの中だけ。サーバーに送る形 SF.normalize は変えない） ----------
  //   見えない文字・記号・絵文字を取る:            ヴァ・ルド / ヴ/ァ/ル/ド / ヴァ🔥ルド / ゼロ幅の空白
  //   濁点が別の字になっているものをまとめる:      う゛ぁるど
  //   小さいかなを大きいかなに、ヴァ行をバ行に:    ミルシエ / バルド
  //   伸ばす字（ー 〜 ― -）と重ねた母音は 1 つに:  ゼ〜ン / ゼーーン / ヴァァァルド
  //   ヴァ(ル)ド・ヴァ!ルド のような、ふつうは文の切れ目に使う記号は、4 文字以上の語だけで取る（別々の言葉がつながらないように）
  const SMALL = 'ァィゥェォッャュョヮヵヶ';
  const LARGE = 'アイウエオツヤユヨワカケ';
  const VA = { ヴア: 'バ', ヴイ: 'ビ', ヴエ: 'ベ', ヴオ: 'ボ', ヴ: 'ブ' };
  function fold(s) {
    return s
      .normalize('NFC')
      .replace(/(?<=[ァ-ヶー])[〜~\u2010-\u2015\u2212-]+/gu, 'ー')
      .replace(/(?<=\d)\.(?=\d)|[。、「」『』【】〈〉《》()[\]{}!?,;:]|([\p{Cf}\p{P}\p{S}\p{Extended_Pictographic}\u034F\u20E3\uFE00-\uFE0F\u{E0100}-\u{E01EF}])/gu, (m, noise) => (noise ? '' : m))
      .replace(/[ァィゥェォッャュョヮヵヶ]/g, (c) => LARGE[SMALL.indexOf(c)])
      .replace(/ー+/g, 'ー')
      .replace(/([アイウエオ])\1+/g, '$1')
      .replace(/ヴ[アイエオ]?/g, (m) => VA[m]);
  }
  // 見えない文字だけを取る（英字だけの語に使う）
  const UNSEEN = /[\p{Cf}\u034F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu;
  const STOPS = /[。、「」『』【】〈〉《》()[\]{}!?,;:]/g;
  const folded = new WeakMap(); // 語の一覧 → { list: そろえた語, long: そのうち 4 文字以上, back: そろえた語 → 元の語 }
  function foldedFor(words) {
    let f = folded.get(words);
    if (!f) {
      f = { list: [], long: [], back: new Map() };
      for (const w of words) {
        // 英字だけの語は、記号を取って探さない（URL の区切りをまたいだ文字がつながって、関係のない投稿に当たる）
        const k = w && !/^[a-z]+$/.test(w) && fold(w);
        // そろえると短くなりすぎる語は使わない（隠しすぎを防ぐ）
        if (!k || [...k].length < 3 || f.back.has(k)) continue;
        f.back.set(k, w);
        f.list.push(k);
        if ([...w].length >= 4) f.long.push(k); // ヴァ → バ と縮む前の長さで数える
      }
      folded.set(words, f);
    }
    return f;
  }
  // 同じ本文を、ネタバレ語と話題の語で続けて見るので、そろえた形を 1 つだけ控える
  let lastText = null;
  let lastFold = '';
  function foldText(t) {
    if (t !== lastText) {
      lastFold = fold(t);
      lastText = t;
    }
    return lastFold;
  }
  // まずそのままの形で探し、なければ、ゆれをそろえた形で探す。戻り値は元の語
  // raw: 空白を残した元の文。渡すと、「KICK OFF 14:00」の OFF と 14 がつながっただけの ff14 のような当たりを捨てる（glued）
  function matchWords(text, words, ignored, raw) {
    const hits = matchAny(text, words, ignored);
    return raw ? hits.filter((w) => !glued(w, raw)) : hits;
  }
  function matchAny(text, words, ignored) {
    const exact = findWords(text, words, ignored);
    if (exact.length || !text || !words || !words.length) return exact;
    const seen = text.replace(UNSEEN, '');
    if (seen !== text) {
      const plain = findWords(seen, words, ignored);
      if (plain.length) return plain;
    }
    const f = foldedFor(words);
    const t = foldText(text);
    let hits = findWords(t, f.list);
    if (!hits.length && t.includes('ー')) hits = findWords(t.replace(/ー/g, ''), f.list);
    if (!hits.length) {
      const joined = t.replace(STOPS, '');
      if (joined !== t) hits = findWords(joined, f.long);
    }
    // ヴ！ァ！ル！ド！・ヴ-ァ-ル-ド: あいだの記号を先に取らないと、ヴとァが「バ」にまとまらない
    if (!hits.length && text.includes('ヴ')) hits = findWords(fold(text.replace(STOPS, '').replace(/[ー〜~\u2010-\u2015\u2212-]/g, '')), f.long);
    if (!hits.length) return maskedWords(text, words).filter((w) => !(ignored && ignored.has(w)));
    return hits.map((k) => f.back.get(k)).filter((w) => !(ignored && ignored.has(w)));
  }
  // 1 文字だけの伏せ字（ヴァ○ド・ヴ*ルド）: 4 文字以上の語で、残りの字がぜんぶ同じ位置で合うときだけ当てる。
  // 頭の 1 文字は、箇条書きの印（○ ● ■ *）と区別がつかないので、5 文字以上の語か、2 文字目が言葉の頭には来ない字の語だけ
  const HEAD_OK = /^(?:.{5}|.[ァィゥェォッャュョヮンー])/u;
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
        if (k >= w.length || from + w.length > text.length || (k === 0 && !HEAD_OK.test(w))) return false;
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

  // 空白を取ってから探すので、「KICK OFF 14:00」「50%OFF 14日まで」の OFF と 14 がつながって、話題の語（ff14）に見える。
  // 英字と数字でできた語は、空白を残した文でも見て、別の英単語の途中から始まるものしかなければ数えない
  // （#PlayFF14・#thankyouFF14 のように、続けて書いたものは数える）
  const MIXED = /^[a-z]+[0-9][a-z0-9.]*$/;
  function glued(w, raw) {
    if (!MIXED.test(w)) return false;
    const s = SF.nfkc(raw);
    const c = [...w].map((x) => (x === '.' ? '\\.' : x));
    if (new RegExp(`(?<![a-z])${c.join('[^\\p{L}\\p{N}]*')}|(?<![aiou])${c.join('')}`, 'iu').test(s)) return false;
    return !new RegExp(`(?<=[a-z])${c.join('').toUpperCase()}`).test(s);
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

  // 「この人は隠さない」（自分だけの設定）が、その人にどこまで効くか。0: 効かない / 1: 文だけ / 2: 画像・動画も。
  // アーリーアクセスより前に選んだ人の画像は、始まったらもう一度隠す（語のない画像が、いちばんのネタバレになるため。選び直せば出る）。
  // 自分で FF14 勢に登録した人には効かない
  function trustOf(handle, ctx) {
    const h = handle ? String(handle).toLowerCase() : '';
    if (h && h === ctx.me) return 2; // 自分
    const t = (h && ctx.trustedAuthors && Object.hasOwn(ctx.trustedAuthors, h) && ctx.trustedAuthors[h]) || 0;
    if (!t || (ctx.manualAuthors && ctx.manualAuthors[h] === true)) return 0;
    return !ctx.startTime || t >= ctx.startTime || Date.now() < ctx.startTime ? 2 : 1;
  }

  function isAutoCandidate(handle, displayName, ctx) {
    const name = SF.normalize(displayName || '');
    if (onWorld(displayName, ctx.worlds)) return true;
    if (findWords(name + '|' + handle, ctx.relatedWords, ctx.ignoredWords).length > 0) return true;
    const count = ctx.relatedPostCount ? ctx.relatedPostCount(handle) : 0;
    return count >= (ctx.autoRelatedPosts || AUTO_RELATED_POSTS);
  }

  // 自分の投稿か。自分で書いたものはネタバレにならないので、隠さない。ほかの人の投稿を引用しているときは、ふつうに見る
  const isMine = (info, ctx) => !!ctx.me && info.handle === ctx.me && (info.quotedHandle ? info.quotedHandle === ctx.me : !info.quotedId && !info.hasQuote);

  /**
   * 1 件の投稿を判定する。
   * info: extract が返す { id, quotedId, text(正規化済み), handle, displayName, quotedHandle, quotedDisplayName, hasMedia }
   * ctx: { level, spoilerWords, relatedWords, ignoredWords:Set, sharedAuthors:Set, manualAuthors:{},
   *        trustedAuthors:{}（隠さない人 → 選んだ時刻）, me（自分の ID）, startTime, manualHidden:Set, cache:Map, relatedPostCount:fn }
   * 戻り値: { action, reason, stage, matched, related, again }
   *   stage は決まった段階（計測用）: 'off' | 'mine' | 'cache' | 'keyword' | 'author' | 'trusted' | 'end'
   *   matched は当たった確定語（画面には出さない。「間違った語」報告に使う）
   *   again は「隠さない人」の画像を、始まったのでまた隠しているとき
   */
  function judge(info, ctx) {
    const level = ctx.level | 0;
    if (level <= 0) return { action: ACTION.SHOW, stage: 'off' };

    // 1. キャッシュ（手元のみ）。引用元・リポスト元の ID も見る
    if (info.id && ctx.manualHidden && ctx.manualHidden.has(info.id)) {
      return { action: ACTION.HIDE, reason: REASON.MANUAL, stage: 'cache' };
    }
    if (isMine(info, ctx)) return { action: ACTION.SHOW, stage: 'mine' };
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

    // 2. キーワード・ハッシュタグ（部分一致）。書き手の断り書きは、どの強さでも隠す
    if (ctx.careTags !== false && (SF.hasCare(info.rawText || info.text, info.text) || (info.displayName && SF.hasCare(info.displayName)))) {
      return { action: ACTION.HIDE, reason: REASON.CARE, stage: 'keyword' };
    }
    const matched = matchWords(info.text, ctx.spoilerWords, ctx.ignoredWords);
    if (matched.length > 0) {
      return { action: ACTION.HIDE, reason: REASON.SPOILER, stage: 'keyword', matched };
    }
    const relatedMatched = matchWords(info.text, ctx.relatedWords, ctx.ignoredWords, info.rawText);
    const r = byTopic(info, ctx, level, relatedMatched);
    // 隠さない人は、「話題の語」と「FF14 をしている人だから」の 2 つの理由だけを外す（ここより上の理由では、ほかの人と同じに隠す）。
    // ほかの人の投稿を引用しているときは、その人も隠さない人のときだけ
    if (r.reason !== REASON.RELATED && r.reason !== REASON.AUTHOR) return r;
    let trust = trustOf(info.handle, ctx);
    if (trust && (info.quotedId || info.quotedHandle)) trust = Math.min(trust, trustOf(info.quotedHandle, ctx));
    if (!trust) return r;
    if (!info.hasMedia || (trust === 2 && level < 5)) return { action: ACTION.SHOW, stage: 'trusted', related: r.related };
    // がっちりは「だれの画像も隠す」約束なので、隠さない人の画像も隠す
    return { action: ACTION.BLUR_MEDIA, reason: level >= 5 ? REASON.MEDIA_ALL : REASON.AUTHOR, stage: 'trusted', again: level < 5, related: r.related };
  }

  // その人が、この投稿を隠す理由になるか（authorStatus と同じ値か null）。隠さない人は理由にしない。
  // 始まる前に「隠さない人」にした人は、どの一覧にいなくても、始まったら画像の理由になる（設定ページとガイドの約束）。
  // 「FF14 をしていない人」と報告した人だけは、理由にしない
  function blame(handle, name, info, ctx) {
    const t = trustOf(handle, ctx);
    if (t > (info.hasMedia ? 1 : 0)) return null;
    return authorStatus(handle, name, ctx) || (t && (ctx.manualAuthors || {})[String(handle).toLowerCase()] !== false ? 'auto' : null);
  }

  // FF14 の話題か・だれの投稿かで決める段階
  function byTopic(info, ctx, level, relatedMatched) {
    const related = relatedMatched.length > 0;
    if (related && level >= 2) {
      return { action: ACTION.HIDE, reason: REASON.RELATED, stage: 'keyword', related, matched: relatedMatched };
    }

    // 3. 投稿者判定（引用元の人・リポストした人も見る。リポストは、その人が流した投稿なので、本人の投稿と同じに扱う）
    // 自分で登録した FF14 勢は、オフ以外のどのレベルでも投稿を丸ごと隠す（登録した人には登録がそのまま効くように）
    const st = [[info.handle, info.displayName], [info.quotedHandle, info.quotedDisplayName], [info.repostedBy, '']].map(([h, name]) => blame(h, name, info, ctx));
    if (st.includes('manual')) {
      return { action: ACTION.HIDE, reason: REASON.AUTHOR, stage: 'author', related };
    }
    // 共有・初期リストで確定した人も、名前などから自動で見つけた人も、強さ 3 は画像・動画だけ、4 から丸ごと隠す（画面の説明のとおり）
    if (level >= 3 && (st.includes('confirmed') || (ctx.autoAuthorAction !== 'none' && st.includes('auto')))) {
      if (level >= 4) return { action: ACTION.HIDE, reason: REASON.AUTHOR, stage: 'author', related };
      if (info.hasMedia) return { action: ACTION.BLUR_MEDIA, reason: REASON.AUTHOR, stage: 'author', related };
    }
    if (level >= 5 && info.hasMedia) {
      return { action: ACTION.BLUR_MEDIA, reason: REASON.MEDIA_ALL, stage: 'author', related };
    }
    return { action: ACTION.SHOW, stage: 'end', related };
  }

  SF.ACTION = ACTION;
  SF.REASON = REASON;
  SF.AUTO_RELATED_POSTS = AUTO_RELATED_POSTS;
  SF.findWords = findWords;
  SF.matchWords = matchWords;
  SF.fold = fold;
  SF.isFF14Author = isFF14Author;
  SF.authorStatus = authorStatus;
  SF.trustOf = trustOf;
  SF.blame = blame;
  SF.judge = judge;
})(globalThis);
