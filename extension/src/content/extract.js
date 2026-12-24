// 前処理: X の投稿（article）から判定に必要な情報を取り出す（仕様 2.3 の 0）。
// 画面の目印（セレクター）は遠隔設定で差し替えられる（仕様 2.15）。
(function (root) {
  const SF = root.SF || (root.SF = {});

  const DEFAULT_ALTS = new Set(['画像', 'Image', 'image', '動画', 'Video', 'GIF', 'Embedded video', '埋め込み動画']);

  function parseStatusId(href) {
    if (!href) return null;
    const m = /\/status\/(\d+)/.exec(href);
    return m ? m[1] : null;
  }

  // 表示名は自由に書けて、「ねこ🐈@Tiamat」のように絵文字（画像）を挟むと、「@Tiamat」だけの部品ができる。
  // 最初の「@…」を ID とすると別の人と取り違えるので、名前のリンクの行き先（/ID）と同じもの、なければ最後のもの（本人の ID は表示名のあとに出る）を使う
  function parseUser(el) {
    if (!el) return { handle: null, displayName: '' };
    const nameLink = el.querySelector('a[role="link"]') || el.querySelector('a');
    // 人のページか、その人の投稿への行き先だけを見る（日時の行にある「/i/…」などを、人と取り違えないように）
    const m = nameLink && /^\/(?!i\/)([A-Za-z0-9_]{1,15})(?:$|\?|\/status\/)/.exec(nameLink.getAttribute('href') || '');
    const linked = m ? m[1].toLowerCase() : null;
    let handle = null;
    for (const span of el.querySelectorAll('span')) {
      const t = (span.textContent || '').trim();
      if (!/^@[A-Za-z0-9_]{1,15}$/.test(t)) continue;
      handle = t.slice(1).toLowerCase();
      if (handle === linked) break;
    }
    return { handle: handle || linked, displayName: nameLink ? (nameLink.textContent || '').trim() : '' };
  }

  // 引用された投稿の中の要素か。旧 X は role="link" の枠、新しい X は投稿の中の article が引用。
  // 投稿を開いたページでは、外側の投稿の名前の行に目印がなく、日時も引用より後ろにあるので、
  // 「最初に見つかったもの」を外側の投稿のものとして扱うと、引用された側と取り違える（2026-12-21 報告）
  function inQuote(n, article) {
    const q = n.parentElement && n.parentElement.closest('[role="link"]:not(a), article');
    return !!q && q !== article && article.contains(q);
  }

  // 投稿の中で、文字を読まないところ: 名前の行・アイコン・日時・操作の行（数字）・「…」などのボタン・自分で足した部品。
  // 人のページへのリンク（返信先・リポストした人の名前）も読まない。名前に話題の語がある人が流した投稿を、ぜんぶ隠さないように
  const QUIET = 'time, a[id$="-time"], [role="group"], [data-testid="Tweet-User-Avatar"], [data-post-avatar], [data-testid="socialContext"], [data-testid="caret"], .sf-ph, .sf-mediabar, .sf-revealbar, .sf-mcover, .sf-menu, .sf-menu-btn';
  // 開いた投稿の中には、返信を書く欄もある（新しい X では form の中の data-composer）。自分が書いている文と、欄の下に出した案内は、投稿の文ではない。
  // 読むと、返信に語を書いただけで、元の投稿ごと（書いている欄も）隠れる
  const WRITING = '[data-composer], form:has(textarea, [contenteditable]), textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], .sf-compose';
  // 目印のない場所に描かれた「書いている文」は、欄に入っている文と同じかどうかで見分ける
  const bare = (x) => SF.normalize(x).replace(/[^\p{L}\p{N}]+/gu, '');
  function typedIn(article) {
    const f = article.getElementsByTagName('textarea');
    return f.length ? [...f].map((x) => bare(x.value)).filter(Boolean) : [];
  }
  const PROFILE = /^\/[A-Za-z0-9_]{1,15}$/;
  const REPOSTED = /(?:リポスト(?:しました)?|reposted)$/i;
  let skipFor = null; // 目印（sel）が変わったときだけ作り直す
  let skip = '';
  function restText(article, sel, typed) {
    if (skipFor !== sel) {
      skipFor = sel;
      skip = `${QUIET}, ${WRITING}, ${sel.user}, ${sel.text}, ${sel.card}`;
    }
    let out = '';
    (function walk(n) {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) out += c.data;
        else if (c.nodeType === 1 && !c.matches(skip) && !(c.nodeName === 'A' && PROFILE.test(c.getAttribute('href') || ''))) {
          if (!c.firstElementChild) out += c.textContent;
          else walk(c);
          if (!/^(?:A|SPAN|B|STRONG|EM|I|IMG)$/.test(c.nodeName)) out += '\n';
        }
      }
    })(article);
    if (!out.trim()) return '';
    // 返信先などの @ID は、話題の語に当てない
    return out
      .replace(/@[A-Za-z0-9_]{1,15}/g, ' ')
      .split('\n')
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => l && !REPOSTED.test(l) && !typed.some((t) => t.includes(bare(l) || '\n')))
      .join('\n');
  }
  // 画像の置き場所の目印に当たらない絵（リンクのカード・記事の表紙）。画像の置き場（CDN）の道筋で見分けるので、画面の作りが変わっても効く
  const PIC = /twimg\.com\/(?:media|card_img)\/|_video_thumb\//;
  function otherPics(article, sel) {
    const out = [...article.getElementsByTagName('video')];
    // 投稿ごとに動くので、img だけを見て、道筋は文字で確かめる（属性の部分一致で探すより速い）
    for (const n of article.getElementsByTagName('img')) if (PIC.test(n.getAttribute('src') || '')) out.push(n);
    return out.filter((n) => !n.closest(sel.media));
  }

  // 「〇〇さんがリポストしました」の人（旧 X: 名前の行の上のリンク）
  function reposter(article) {
    const n = article.querySelector('[data-testid="socialContext"]');
    const a = n && (n.closest('a[href^="/"]') || n.querySelector('a[href^="/"]'));
    const m = a && /^\/([A-Za-z0-9_]{1,15})$/.exec(a.getAttribute('href'));
    return m ? m[1].toLowerCase() : null;
  }

  // カードの文字。画像の上に置いた自分のカバー（.sf-mcover）の文字は読まない。
  // 読むと「FF14をプレイしている人の投稿です」を投稿の文と取り違え、FF14 の話題として投稿ごと隠してしまう
  function ownText(el) {
    let t = el.textContent || '';
    for (const n of el.querySelectorAll('.sf-mcover')) t = t.replace(n.textContent, '');
    return t;
  }

  // X は絵文字を画像（<img alt="⚠️">）で描くので、textContent では消える。
  // 「⚠️ネタバレ⚠️」のような断り書きの印を読めるよう、断り書きを見る文（rawText）にだけ alt を足す
  function withEmoji(el) {
    const imgs = el.getElementsByTagName('img');
    if (!imgs.length) return el.textContent || '';
    const c = el.cloneNode(true);
    for (const i of [...c.getElementsByTagName('img')]) i.replaceWith(i.getAttribute('alt') || '');
    return c.textContent;
  }

  // 「/ID/status/数字」を読む。「/i/status/…」「/i/web/status/…」は、だれの投稿か分からない
  const STATUS = /^\/(?!i\/)([A-Za-z0-9_]{1,15})\/status\/(\d+)/;
  function statusOf(path) {
    const m = STATUS.exec(path || '');
    return m ? { handle: m[1].toLowerCase(), id: m[2] } : null;
  }
  // 名前の行に目印がないときの、投稿者の ID
  // id: この投稿の ID。引用や本文のリンクから借りた ID なら null（引用された人を投稿者と取り違える）
  function authorWithoutMark(article, sel, id) {
    // 1. この投稿を指す行き先（囲む要素・本文やカードの外のリンク・開いているページの URL）
    const wrap = article.parentElement && article.parentElement.closest('[data-href*="/status/"]');
    const paths = [wrap && wrap.getAttribute('data-href'), ...ownStatusLinks(article, sel).map((a) => a.getAttribute('href')), typeof location === 'undefined' ? '' : location.pathname];
    const at = id ? paths.map(statusOf).find((s) => s && s.id === id) : null;
    // 2. いちばん上にある人へのリンクと、その人の「@ID」の文字がそろっているとき（投稿を指すリンクがどこにもない画面）。
    // 先頭の 1 人だけを見る。下の「返信先: @ID」などを、投稿者と取り違えないように
    const people = [...article.querySelectorAll('a[href^="/"]')].filter((a) => PROFILE.test(a.getAttribute('href')) && !inQuote(a, article) && !a.closest(`[data-testid="socialContext"], ${sel.text}, ${sel.card}`) && !REPOSTED.test((a.textContent || '').trim()));
    const top = people[0] && !/^@/.test((people[0].textContent || '').trim()) ? people[0].getAttribute('href').slice(1).toLowerCase() : null; // 「@…」は、名前ではなく「返信先: @ID」のほう
    // 2 つが食い違うときは、だれの投稿か分からないとする（本文の中の URL や、リポストした人の名前を拾ったことがある）
    if (at) return !top || top === at.handle ? at.handle : null;
    if (!top) return null;
    const said = [...article.querySelectorAll('span, div, a')].find((n) => !n.firstElementChild && /^@[A-Za-z0-9_]{1,15}$/.test((n.textContent || '').trim()) && !inQuote(n, article) && !n.closest(`${sel.text}, ${sel.card}`));
    return said && said.textContent.trim().toLowerCase() === '@' + top ? top : null;
  }
  // 投稿の中で、この投稿を指しているリンク。引用・本文・カードの中（ほかの投稿の URL を書いただけのことがある）と、
  // 画像・動画（ほかの人の動画を使った投稿では、元の投稿を指す）は除く
  function ownStatusLinks(article, sel) {
    return [...article.querySelectorAll('a[href*="/status/"]')].filter((a) => {
      const box = a.closest(`${sel.text}, ${sel.card}`);
      return !inQuote(a, article) && !(box && article.contains(box)) && !/\/status\/\d+\/(?:photo|video)\b/.test(a.getAttribute('href'));
    });
  }
  // 引用の枠らしい入れ子の article があるか。行き先が X の外だけなら、リンクのカード
  function hasQuoteFrame(article) {
    return [...article.querySelectorAll('article')].some((q) => {
      const box = q.closest('[data-href]');
      const to = [box && box !== article && article.contains(box) ? box.getAttribute('data-href') : null, ...[...q.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))].filter(Boolean);
      return !to.length || to.some((h) => !/^https?:\/\/(?!(?:[a-z]+\.)?(?:x|twitter)\.com\/)/i.test(h));
    });
  }

  /**
   * 投稿 ID、本文、ハッシュタグ、投稿者（表示名・ID）、引用元、画像の有無を取り出す。
   * 本文は表記をそろえた（正規化した）ものを返す。
   */
  function extract(article, selectors) {
    const sel = selectors || SF.DEFAULT_CONFIG.selectors;
    // <time> を囲むリンクが投稿のパーマリンク。引用の枠の中にあるものは引用元。
    // 新しい X には <time> がなく、id が「-time」で終わるリンクがパーマリンク
    const mainIds = [];
    const quoteIds = [];
    let permaHref = null;
    for (const t of article.querySelectorAll('time, a[id$="-time"]')) {
      const a = t.closest('a');
      const id = parseStatusId(a && a.getAttribute('href'));
      if (!id || mainIds.includes(id) || quoteIds.includes(id)) continue;
      if (inQuote(t, article)) quoteIds.push(id);
      else {
        if (!mainIds.length) permaHref = a.getAttribute('href');
        mainIds.push(id);
      }
    }
    let id = mainIds[0] || null;
    let borrowed = false; // ほかの投稿のものかもしれない ID
    if (!id) {
      // 新しい X のタイムラインでは、投稿を囲む要素（data-href）にパーマリンクがある
      const wrap = article.parentElement && article.parentElement.closest('[data-href*="/status/"]');
      id = parseStatusId(wrap && wrap.getAttribute('data-href'));
    }
    if (!id) {
      const own = ownStatusLinks(article, sel)[0];
      const a = own || article.querySelector('a[href*="/status/"]');
      borrowed = !own;
      id = parseStatusId(a && a.getAttribute('href'));
    }
    // 引用の枠が見分けられないとき（目印が変わったときなど）は、これまでどおり 2 つ目の日時を引用元とする
    let quotedId = quoteIds.find((q) => q !== id) || mainIds.find((m) => m !== id) || null;
    // 引用の枠そのものが持つ行き先（新しい X の data-href）。枠の中の日時・名前に目印がないときに使う
    let frame = null;
    for (const n of article.querySelectorAll('[data-href*="/status/"]')) {
      const s = statusOf(n.getAttribute('data-href'));
      if (s && s.id !== id && (!quotedId || s.id === quotedId)) {
        frame = s;
        quotedId = s.id;
        break;
      }
    }

    // 本文（ハッシュタグは本文内のリンクとして含まれる）＋リンクカードの文字
    const parts = [];
    const marks = []; // 同じ文に絵文字を足したもの
    // 旧・新の目印が同じ本文の外側と内側に当たったときは、外側だけを使う（同じ文を 2 回読まない）
    const typed = typedIn(article);
    for (const el of article.querySelectorAll(sel.text)) {
      const outer = el.parentElement && el.parentElement.closest(sel.text);
      if (outer && article.contains(outer)) continue;
      if (typed.length) {
        const w = el.closest(WRITING);
        if ((w && article.contains(w)) || typed.some((t) => t.includes(bare(el.textContent || '') || '\n'))) continue;
      }
      parts.push(el.textContent || '');
      marks.push(withEmoji(el));
    }
    for (const el of article.querySelectorAll(sel.card)) parts.push(ownText(el));
    // 投稿者が画像に付けた説明文（alt）。X が自動で付ける「画像」などは除く（仕様 2.16）
    for (const img of article.querySelectorAll(`:is(${sel.media}) img[alt]`)) {
      const alt = (img.getAttribute('alt') || '').trim();
      if (alt && !DEFAULT_ALTS.has(alt)) parts.push(alt);
    }
    // 目印に当たらない部品（アンケート・記事・背景情報・新しい X のカードなど）の文字も読む。
    // 「読むところ」を並べると X が部品を足すたびに漏れるので、「読まないところ」だけを決める
    const base = id ? '' : SF.normalize(parts.join('\n')); // 投稿 ID がないときの目印に使う（票の数・残り時間などで変わらない分）
    const rest = restText(article, sel, typed);
    if (rest) parts.push(rest);
    const rawText = marks.concat(parts.slice(marks.length)).join('\n');

    // 名前の行: 引用の枠の外にある最初のものが投稿者、枠の中のものが引用元の投稿者
    const users = [...article.querySelectorAll(sel.user)];
    const outer = users.filter((u) => !inQuote(u, article));
    const inner = users.filter((u) => inQuote(u, article));
    const main = parseUser(outer[0]);
    if (!main.handle) {
      // 新しい X: アイコン画像の説明（alt）が「@ID」
      const img = article.querySelector('[data-post-avatar] img[alt^="@"]');
      const m = img && /^@([A-Za-z0-9_]{1,15})$/.exec(img.getAttribute('alt') || '');
      if (m) main.handle = m[1].toLowerCase();
    }
    if (!main.handle && permaHref) {
      // 名前の行に目印がないとき（新しい X の詳細ページなど）: パーマリンク「/ID/status/数字」の ID
      const s = statusOf(permaHref);
      if (s) main.handle = s.handle;
    }
    if (!main.handle) main.handle = authorWithoutMark(article, sel, borrowed ? null : id);
    const quoted = parseUser(inner[0] || outer[1]);
    if (!quoted.handle && frame) quoted.handle = frame.handle;

    return {
      id,
      quotedId,
      hasQuote: !!quotedId || hasQuoteFrame(article), // だれの投稿か読めない引用も含む
      rawText,
      base,
      text: SF.normalize(parts.join('\n')),
      handle: main.handle,
      displayName: main.displayName,
      quotedHandle: quoted.handle,
      quotedDisplayName: quoted.displayName,
      repostedBy: reposter(article),
      hasMedia: !!article.querySelector(sel.media) || otherPics(article, sel).length > 0,
    };
  }

  SF.extract = extract;
  SF.otherPics = otherPics;
  SF.inQuote = inQuote;
})(globalThis);
