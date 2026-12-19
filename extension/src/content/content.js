// X の画面に判定結果を当てる（仕様 2.3 / 2.4 / 2.6 / 2.8 / 5.5）。
(function () {
  const SF = globalThis.SF;
  const ARTICLE = 'article[data-testid="tweet"]';
  const html = document.documentElement;

  // 読み込み直後から安全側: 設定を読むまで投稿はぼかしておく
  html.classList.add('sf-on', 'sf-hide-trends');

  let ctx = null; // 判定に使う状態
  let gen = 0; // リストや設定が変わるたびに増やす（判定し直しの合図）
  const resultCache = new Map(); // 投稿 ID → 判定結果（手元のみ・ページ内）
  const revealed = new Set(); // 「表示する」を押した投稿（再読み込みまで表示したまま）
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

  const STATE_KEYS = ['settings', 'shared', 'myWords', 'ignoredWords', 'manualAuthors', 'manualHidden', 'authorStats'];

  async function loadState() {
    const s = await chrome.storage.local.get(STATE_KEYS);
    const settings = s.settings || { level: SF.CONFIG.DEFAULT_LEVEL };
    const shared = s.shared || {};
    const my = SF.decode(s.myWords, []);
    // 同梱の初期リストは、配布リストをまだ取得していないときだけ使う
    // （サーバーは同じ初期リストを開発者登録として持つので、開発者の取り消しが効くようにする）
    const init = shared.version ? { spoiler: '', related: '', authors: '' } : SF.INITIAL_LISTS;
    const words = (kind, ...lists) =>
      [...new Set([].concat(...lists, my.filter((w) => w.kind === kind).map((w) => w.v)))].filter(Boolean);
    const authorStats = s.authorStats || {};
    ctx = {
      level: settings.level | 0,
      spoilerWords: words('spoiler', SF.decode(init.spoiler, []), SF.decode(shared.spoiler, [])),
      relatedWords: words('related', SF.decode(init.related, []), SF.decode(shared.related, [])),
      ignoredWords: new Set(SF.decode(s.ignoredWords, [])),
      sharedAuthors: new Set([].concat(SF.decode(init.authors, []), SF.decode(shared.authors, []))),
      manualAuthors: s.manualAuthors || {},
      manualHidden: new Set(s.manualHidden || []),
      relatedPostCount: (h) => (authorStats[h] ? authorStats[h].length : 0),
      cache: resultCache,
    };
    gen += 1;
    resultCache.clear();
    html.classList.toggle('sf-on', ctx.level > 0);
    html.classList.toggle('sf-hide-trends', ctx.level >= 1);
    scanAll();
  }

  let reloadTimer = null;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (!STATE_KEYS.some((k) => k in changes)) return;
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
    article.querySelectorAll(':scope > .sf-ph, :scope > .sf-mediabar, :scope > .sf-menu-btn, :scope > .sf-menu').forEach((n) =>
      n.remove()
    );
    delete article.dataset.sfAction;
  }

  function process(article) {
    if (!ctx) return;
    const info = SF.extract(article);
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

    if (revealed.has(key)) {
      apply(article, { action: SF.ACTION.SHOW, stage: 'revealed' }, info, key);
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

  function apply(article, result, info, key) {
    article.dataset.sfAction = result.action;
    if (result.action === SF.ACTION.HIDE) {
      article.appendChild(placeholder(article, result, info, key));
    } else if (result.action === SF.ACTION.BLUR_MEDIA) {
      // X（React）が管理する要素の内側には差し込まず、article の末尾に足す
      article.appendChild(mediaBar(article, result, key));
    }
    if (ctx.level > 0 && result.stage !== 'off') article.appendChild(menuButton(article, info, key, result));
    article.dataset.sfDone = '1';
  }

  function reveal(article, key) {
    revealed.add(key);
    article.dataset.sfGen = '';
    process(article);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  function button(label, onClick, primary) {
    const b = el('button', 'sf-btn' + (primary ? ' sf-primary' : ''), label);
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

  function placeholder(article, result, info, key) {
    const ph = stopClicks(el('div', 'sf-ph'));
    const label = SF.REASON_LABEL[result.reason] || '';
    // 理由に語そのものは書かない（仕様 2.8）
    ph.appendChild(el('span', 'sf-msg', `ネタバレの可能性があります（理由: ${label}）`));
    ph.appendChild(button('表示する', () => reveal(article, key), true));
    ph.appendChild(
      button('隠す必要なかった', () => {
        send({ type: 'reportOverhide' });
        reveal(article, key);
        toast('報告しました。ありがとうございます');
      })
    );
    if (result.reason === SF.REASON.SPOILER && result.matched && result.matched.length) {
      ph.appendChild(
        button('間違った語', () => {
          if (!confirm('この投稿を隠した語を「間違い」として報告し、この端末では使わないようにします。よろしいですか？')) return;
          send({ type: 'reportWrong', words: result.matched });
          revealed.add(key);
          toast('「間違った語」として報告しました');
        })
      );
    }
    return ph;
  }

  function mediaBar(article, result, key) {
    const bar = stopClicks(el('div', 'sf-mediabar'));
    const label = SF.REASON_LABEL[result.reason] || '';
    bar.appendChild(el('span', 'sf-msg', `画像・動画をぼかしています（理由: ${label}）`));
    bar.appendChild(button('表示する', () => reveal(article, key), true));
    return bar;
  }

  function menuButton(article, info, key, result) {
    const b = stopClicks(el('button', 'sf-menu-btn', '⚑'));
    b.type = 'button';
    b.title = 'ネタバレフィルター';
    b.addEventListener('click', (ev) => {
      ev.preventDefault();
      const open = article.querySelector(':scope > .sf-menu');
      if (open) {
        open.remove();
        return;
      }
      article.appendChild(menu(article, info, key, result));
    });
    return b;
  }

  function menu(article, info, key, result) {
    const m = stopClicks(el('div', 'sf-menu'));
    const item = (label, fn) => {
      const b = el('button', null, label);
      b.type = 'button';
      b.addEventListener('click', (ev) => {
        ev.preventDefault();
        m.remove();
        fn();
      });
      m.appendChild(b);
    };
    if (result.action !== SF.ACTION.HIDE) {
      item('ネタバレが見えた（この投稿を隠す）', () => {
        revealed.delete(key);
        send({ type: 'hidePost', id: info.id });
        toast('この投稿を隠しました。ネタバレの語を選択して登録すると、ほかの人も守れます');
      });
    }
    if (info.handle) {
      const manual = ctx.manualAuthors[info.handle];
      if (manual !== true) {
        item(`@${info.handle} を FF14 勢に登録`, async () => {
          const r = await send({ type: 'setAuthor', handle: info.handle, isFF14: true });
          toast(`FF14 勢に登録しました${countText(r)}`);
        });
      }
      if (manual !== false) {
        item(`@${info.handle} は FF14 勢ではない`, async () => {
          await send({ type: 'setAuthor', handle: info.handle, isFF14: false });
          toast('FF14 勢ではないと登録しました');
        });
      }
      if (manual === true || manual === false) {
        item(`@${info.handle} の登録を取り消す`, async () => {
          await send({ type: 'setAuthor', handle: info.handle, isFF14: null });
          toast('登録を取り消しました');
        });
      }
    }
    return m;
  }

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
    document.querySelectorAll(ARTICLE).forEach(process);
  }

  // MutationObserver はページの描画前に動くので、判定前の投稿が一瞬見えることはない
  const observer = new MutationObserver((records) => {
    if (!ctx) return;
    const targets = new Set();
    for (const r of records) {
      const t = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      const a = t && t.closest && t.closest(ARTICLE);
      if (a) targets.add(a);
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.matches(ARTICLE)) targets.add(n);
        else if (n.firstElementChild) n.querySelectorAll(ARTICLE).forEach((x) => targets.add(x));
      }
    }
    targets.forEach(process);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  // ぼかした画像のクリックで拡大表示が開かないようにする
  document.addEventListener(
    'click',
    (ev) => {
      const t = ev.target;
      if (!(t instanceof Element)) return;
      const article = t.closest('article[data-sf-action="blurMedia"]');
      if (article && t.closest(SF.MEDIA_SELECTOR)) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    },
    true
  );

  // ---------- 文字を選択して登録（仕様 2.4 の 1） ----------

  let selIcon = null;
  let selPop = null;

  function closeSelection() {
    if (selIcon) selIcon.remove();
    if (selPop) selPop.remove();
    selIcon = selPop = null;
  }

  function selectedText() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const text = sel.toString().trim();
    const len = [...SF.normalize(text)].length;
    if (len < SF.MIN_USER_WORD_LENGTH || len > SF.MAX_WORD_LENGTH) return null;
    const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    if (!node || node.closest('.sf-pop, .sf-menu, .sf-ph, input, textarea, [contenteditable="true"]')) return null;
    return { text, rect: sel.getRangeAt(0).getBoundingClientRect() };
  }

  document.addEventListener('mouseup', (ev) => {
    if (ev.target instanceof Element && ev.target.closest('.sf-sel-icon, .sf-pop')) return;
    setTimeout(() => {
      closeSelection();
      // フィルターがオフのクリア済みの人も登録できるよう、レベルに関係なく出す
      if (!ctx) return;
      const s = selectedText();
      if (!s) return;
      selIcon = el('button', 'sf-sel-icon', '⚑');
      selIcon.type = 'button';
      selIcon.title = 'ネタバレに追加';
      selIcon.style.left = `${window.scrollX + s.rect.right + 4}px`;
      selIcon.style.top = `${window.scrollY + s.rect.bottom + 4}px`;
      selIcon.addEventListener('mousedown', (e) => e.preventDefault()); // 選択を消さない
      selIcon.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openSelectionPop(s);
      });
      document.body.appendChild(selIcon);
    }, 0);
  });

  function openSelectionPop(s) {
    if (selPop) selPop.remove();
    selPop = el('div', 'sf-pop');
    selPop.style.left = `${window.scrollX + s.rect.right + 4}px`;
    selPop.style.top = `${window.scrollY + s.rect.bottom + 36}px`;
    const add = el('button', null, 'ネタバレに追加');
    add.type = 'button';
    add.addEventListener('mousedown', (e) => e.preventDefault());
    add.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeSelection();
      window.getSelection().removeAllRanges();
      const r = await send({ type: 'addWord', value: s.text, kind: 'spoiler' });
      toastAdded(r);
    });
    selPop.appendChild(add);
    document.body.appendChild(selPop);
  }

  document.addEventListener('scroll', closeSelection, { passive: true, capture: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSelection();
  });

  // ---------- 通知 ----------

  function countText(r) {
    if (!r || typeof r.reporters !== 'number') return '';
    return `（みんなからの報告: ${r.reporters} 件${r.published ? '・全員に配布中' : ''}）`;
  }

  function toastAdded(r) {
    if (!r) return toast('登録できませんでした（拡張機能を再読み込みしてください）');
    if (!r.ok) {
      const msg = { too_short: '3 文字以上を選んでください', too_long: '長すぎます' }[r.error] || '登録できませんでした';
      return toast(msg);
    }
    if (r.error === 'rate_limited') return toast('今日の送信上限に達したため、この端末だけに登録しました');
    if (r.queued) return toast('ネタバレ語に追加しました（サーバーにはあとで送ります）');
    toast('ネタバレ語に追加しました' + countText(r));
  }

  let toastTimer = null;
  function toast(text) {
    let t = document.querySelector('.sf-toast');
    if (!t) {
      t = el('div', 'sf-toast');
      document.documentElement.appendChild(t);
    }
    t.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 4000);
  }

  loadState();
})();
