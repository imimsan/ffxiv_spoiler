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

  function parseUser(el) {
    if (!el) return { handle: null, displayName: '' };
    let handle = null;
    let displayName = '';
    for (const span of el.querySelectorAll('span')) {
      const t = (span.textContent || '').trim();
      if (!handle && /^@[A-Za-z0-9_]{1,15}$/.test(t)) handle = t.slice(1).toLowerCase();
    }
    const nameLink = el.querySelector('a[role="link"]') || el.querySelector('a');
    if (nameLink) displayName = (nameLink.textContent || '').trim();
    if (!handle && nameLink) {
      const m = /^\/([A-Za-z0-9_]{1,15})(?:$|[/?])/.exec(nameLink.getAttribute('href') || '');
      if (m) handle = m[1].toLowerCase();
    }
    return { handle, displayName };
  }

  /**
   * 投稿 ID、本文、ハッシュタグ、投稿者（表示名・ID）、引用元、画像の有無を取り出す。
   * 本文は表記をそろえた（正規化した）ものを返す。
   */
  function extract(article, selectors) {
    const sel = selectors || SF.DEFAULT_CONFIG.selectors;
    // <time> を囲むリンクが投稿のパーマリンク。2 つ目以降は引用元。
    // 新しい X には <time> がなく、id が「-time」で終わるリンクがパーマリンク
    const timeIds = [];
    let permaHref = null;
    for (const t of article.querySelectorAll('time, a[id$="-time"]')) {
      const a = t.closest('a');
      const id = parseStatusId(a && a.getAttribute('href'));
      if (id && !timeIds.includes(id)) {
        if (!timeIds.length) permaHref = a.getAttribute('href');
        timeIds.push(id);
      }
    }
    let id = timeIds[0] || null;
    if (!id) {
      // 新しい X のタイムラインでは、投稿を囲む要素（data-href）にパーマリンクがある
      const wrap = article.parentElement && article.parentElement.closest('[data-href*="/status/"]');
      id = parseStatusId(wrap && wrap.getAttribute('data-href'));
    }
    if (!id) {
      const a = article.querySelector('a[href*="/status/"]');
      id = parseStatusId(a && a.getAttribute('href'));
    }
    const quotedId = timeIds[1] || null;

    // 本文（ハッシュタグは本文内のリンクとして含まれる）＋リンクカードの文字
    const parts = [];
    // 旧・新の目印が同じ本文の外側と内側に当たったときは、外側だけを使う（同じ文を 2 回読まない）
    for (const el of article.querySelectorAll(sel.text)) {
      const outer = el.parentElement && el.parentElement.closest(sel.text);
      if (outer && article.contains(outer)) continue;
      parts.push(el.textContent || '');
    }
    for (const el of article.querySelectorAll(sel.card)) parts.push(el.textContent || '');
    // 投稿者が画像に付けた説明文（alt）。X が自動で付ける「画像」などは除く（仕様 2.16）
    for (const img of article.querySelectorAll(`:is(${sel.media}) img[alt]`)) {
      const alt = (img.getAttribute('alt') || '').trim();
      if (alt && !DEFAULT_ALTS.has(alt)) parts.push(alt);
    }
    const rawText = parts.join('\n');

    const users = article.querySelectorAll(sel.user);
    const main = parseUser(users[0]);
    if (!main.handle) {
      // 新しい X: アイコン画像の説明（alt）が「@ID」
      const img = article.querySelector('[data-post-avatar] img[alt^="@"]');
      const m = img && /^@([A-Za-z0-9_]{1,15})$/.exec(img.getAttribute('alt') || '');
      if (m) main.handle = m[1].toLowerCase();
    }
    if (!main.handle && permaHref) {
      // 名前の行に目印がないとき（新しい X の詳細ページなど）: パーマリンク「/ID/status/数字」の ID
      const m = /^\/([A-Za-z0-9_]{1,15})\/status\/\d+/.exec(permaHref);
      if (m) main.handle = m[1].toLowerCase();
    }
    const quoted = parseUser(users[1]);

    return {
      id,
      quotedId,
      rawText,
      text: SF.normalize(rawText),
      handle: main.handle,
      displayName: main.displayName,
      quotedHandle: quoted.handle,
      quotedDisplayName: quoted.displayName,
      hasMedia: !!article.querySelector(sel.media),
    };
  }

  SF.extract = extract;
})(globalThis);
