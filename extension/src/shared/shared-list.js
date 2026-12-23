// 配布リストを受け取ったときの確かめと、消えた語の取り置き（background.js から使う。DOM にも storage にも触らない）。
// 守りの向き: こわれた一覧・急に空になった一覧・「間違い」の票で外れた語のために、いま隠しているものが一斉に見えないようにする
(function (root) {
  const SF = root.SF || (root.SF = {});

  // 使える値だけを、使える形にして返す（だめなら null）。語は表記をそろえ直す（1 回では形が落ち着かない文字の組があるため、捨てない）
  const word = (w) => {
    if (typeof w !== 'string') return null;
    const v = SF.normalize(SF.normalize(w));
    return v && [...v].length <= SF.MAX_WORD_LENGTH ? v : null;
  };
  const RULES = {
    spoiler: { read: word, max: 10000 },
    related: { read: word, max: 5000 },
    authors: { read: (h) => (typeof h === 'string' && /^[a-z0-9_]{1,15}$/.test(h) ? h : null), max: 30000 },
    posts: { read: (id) => (typeof id === 'string' && /^\d{1,25}$/.test(id) ? id : null), max: 10000, optional: true },
  };

  // サーバーの返事 → { version, spoiler, related, authors, posts, counts }。形がこわれていれば null（前の一覧を使い続ける）。
  // 多すぎて切るときは、いま使っている語（prev）を先に残す（一覧を無関係の語であふれさせても、守りが外れないように）
  function readSharedList(data, prev = {}) {
    if (!data || typeof data !== 'object' || !Number.isFinite(data.version) || data.version <= 0) return null;
    const out = { version: data.version, counts: data.counts && typeof data.counts === 'object' ? data.counts : {} };
    for (const [kind, rule] of Object.entries(RULES)) {
      const list = SF.decode(data[kind], undefined);
      if (!Array.isArray(list)) {
        if (rule.optional && data[kind] === undefined) {
          out[kind] = [];
          continue;
        }
        return null;
      }
      const all = new Set(list.map(rule.read).filter(Boolean));
      if (all.size <= rule.max) out[kind] = [...all];
      else {
        const old = (prev[kind] || []).filter((v) => all.has(v));
        out[kind] = [...new Set([...old, ...all])].slice(0, rule.max);
      }
    }
    return out;
  }

  const KEEP_MS = 24 * 60 * 60 * 1000;
  // みんなのリストから消えた語を、このパソコンではしばらく隠し続ける。kept: { 語: 消えた時刻 }。
  // すぐに使うのをやめたい人は「この語を外す」で外せる。dropped: 運営が消した語（待たずに外す）
  function keepVanished(prev, next, kept, now, dropped = []) {
    const has = new Set([...next, ...dropped]);
    const out = {};
    for (const [w, t] of Object.entries(kept || {})) if (!has.has(w) && now - t < KEEP_MS && t <= now) out[w] = t;
    for (const w of prev || []) if (!has.has(w) && !(kept && w in kept)) out[w] = now;
    return out;
  }
  // 10 件以上あった一覧が 1 回で半分より少なくなるのは、ふつうの取り消しではない
  const shrunk = (prev, next) => prev.length >= 10 && next.length < prev.length / 2;

  SF.readSharedList = readSharedList;
  SF.keepVanished = keepVanished;
  SF.listShrunk = shrunk;
  SF.KEEP_VANISHED_MS = KEEP_MS;
})(globalThis);
