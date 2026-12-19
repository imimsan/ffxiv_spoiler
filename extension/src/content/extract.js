// 前処理: X の投稿（article）から判定に必要な情報を取り出す（仕様 2.3 の 0）。
// X の画面構造の変更には追従しない前提（仕様 1）。
(function (root) {
  const SF = root.SF || (root.SF = {});

  const MEDIA_SELECTOR = [
    '[data-testid="tweetPhoto"]',
    '[data-testid="videoPlayer"]',
    '[data-testid="videoComponent"]',
    '[data-testid="card.layoutLarge.media"]',
    '[data-testid="card.layoutSmall.media"]',
  ].join(',');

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
  function extract(article) {
    // <time> を囲むリンクが投稿のパーマリンク。2 つ目以降は引用元
    const timeIds = [];
    for (const t of article.querySelectorAll('time')) {
      const id = parseStatusId(t.closest('a') && t.closest('a').getAttribute('href'));
      if (id && !timeIds.includes(id)) timeIds.push(id);
    }
    let id = timeIds[0] || null;
    if (!id) {
      const a = article.querySelector('a[href*="/status/"]');
      id = parseStatusId(a && a.getAttribute('href'));
    }
    const quotedId = timeIds[1] || null;

    // 本文（ハッシュタグは本文内のリンクとして含まれる）＋リンクカードの文字
    const parts = [];
    for (const el of article.querySelectorAll('[data-testid="tweetText"]')) parts.push(el.textContent || '');
    for (const el of article.querySelectorAll('[data-testid="card.wrapper"]')) parts.push(el.textContent || '');
    const rawText = parts.join('\n');

    const users = article.querySelectorAll('[data-testid="User-Name"]');
    const main = parseUser(users[0]);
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
      hasMedia: !!article.querySelector(MEDIA_SELECTOR),
    };
  }

  SF.MEDIA_SELECTOR = MEDIA_SELECTOR;
  SF.extract = extract;
})(globalThis);
