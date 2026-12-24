// 投稿（article）の外に出るネタバレを止める。
//   題名: X は、開いた投稿の本文をそのままタブの題名に入れる（タブの列・ブラウザの履歴・「戻る」の一覧に出る）
//   文字: 通知の抜き書き・今日のニュース・話題のページ・記事を読む画面・プロフィール・ホバーの窓など。
//         場所を並べると、X が場所を足すたびに漏れる。場所は決めず、ネタバレ語のある 1 行（1 段落）だけを隠す
//   画像: メディア欄・検索の画像の一覧と、拡大表示（隠した投稿の画像を、投稿の外で見せない）
// 位置や getComputedStyle は読まない。語の判定は judge.js、語と強さは content.js から受け取る
(function (root) {
  const SF = root.SF || (root.SF = {});

  // host: { ctx(), sel(), own（自分の部品の目印）, isOpen(id), fresh(article), resultOf(id), reveal(id, 案内した理由), peek(id, 案内した理由) }
  SF.makeGuard = function makeGuard(host) {
    const { FIELD, el, button, icon, cover: ticket } = SF.dom;
    const T = SF.TEXT;
    const { HIDE, SHOW } = SF.ACTION;
    const html = document.documentElement;
    const POST = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/;
    const on = () => !!host.ctx() && host.ctx().level > 0;
    const words = (text) => {
      const c = host.ctx();
      return SF.matchWords(SF.normalize(text), c.spoilerWords, c.ignoredWords).length > 0;
    };

    // ---------- 文字 ----------
    const dirty = new Set(); // 確かめる要素（投稿の外で足された・変わったもの）
    const opened = new Set(); // 「表示する」を押した行（X が描き直しても、隠し直さない）
    // 見にいかないところ: 投稿（content.js が見る）・自分で書く欄・左のメニュー・自分の部品
    const skip = () =>
      `${host.sel().article}, ${FIELD}, head, script, style, noscript, nav, header[role="banner"], ${host.own}`;
    // 見にいかないページ: 自分の設定と下書き、知っている人とのやりとり、ログイン
    const MINE = /^\/(settings|messages|i\/chat|i\/flow|login|logout|compose\/post\/unsent)(\/|$)/;
    const mine = () => MINE.test(location.pathname);

    function textOf(n, S) {
      if (n.nodeType === 3) return n.data;
      if (n.nodeType !== 1 || n.matches(S)) return '';
      if (!n.firstElementChild || !n.querySelector(S)) return n.textContent;
      let t = '';
      for (let c = n.firstChild; c; c = c.nextSibling) t += textOf(c, S);
      return t;
    }
    const BLOCK = /^(?:DIV|P|LI|UL|OL|SECTION|ARTICLE|ASIDE|MAIN|HEADER|FOOTER|BLOCKQUOTE|BUTTON|TABLE|TBODY|TR|TD|H[1-6])$/;
    // 語が入っている、いちばん内側の要素を探す（語があるときだけ動く）
    function find(n, S) {
      let inner = false;
      for (const c of n.children) {
        if (c.matches(S) || !words(textOf(c, S))) continue;
        inner = true;
        find(c, S);
      }
      if (inner) return;
      // となりの行とまたいだ、たまたまの並びは数えない
      const runs = [''];
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 1 && (c.matches(S) || BLOCK.test(c.nodeName))) runs.push('');
        else runs[runs.length - 1] += textOf(c, S);
      }
      if (runs.some((x) => x && words(x))) cover(n, S);
    }
    // 隠す 1 行（1 段落）。行の中のリンク（#タグ）なら、その文ごと。投稿や入力欄を含む大きな枠までは広げない
    function lineOf(n, S) {
      const u = n.closest('div[dir], p, li, h1, h2, h3, h4, h5, a, [role="link"], button, div');
      const line = (u && u.nodeName === 'A' && u.parentElement.closest('div[dir], p')) || u;
      return line && !line.querySelector(S) ? line : n;
    }
    const keyOf = (n, S) => SF.normalize(textOf(n, S)).slice(0, 400);
    // 自分がいま書いている文か。X は、入力欄に打った文字を、入力欄の外の面にも描く。そこを隠すと、自分の文が読めなくなる。
    // 面には、高さをそろえるための空白や見えない字が足されていることがあるので、文字と数字だけで比べる
    const bare = (x) => SF.normalize(x).replace(/[^\p{L}\p{N}]+/gu, '');
    function typing(n, S) {
      const t = bare(textOf(n, S));
      return !!t && [...document.querySelectorAll(FIELD)].some((f) => f.type !== 'password' && bare(typeof f.value === 'string' ? f.value : f.textContent).includes(t));
    }
    function cover(n, S) {
      const u = lineOf(n, S);
      // 投稿や入力欄ごと消すことはしない
      if (u.matches('body, main') || [...u.querySelectorAll(S)].some((x) => !x.matches(host.own))) return;
      const outer = u.closest('[data-sf-stray]');
      // X が文字を入れ直すと、足したボタンが消えることがある。そのときは付け直す
      if (outer && (outer !== u || u.querySelector(':scope > .sf-stray'))) return;
      const key = keyOf(u, S);
      if (opened.has(key) || typing(u, S)) return;
      u.dataset.sfStray = 'hide';
      const b = el('button', key.length > 160 ? 'sf-stray sf-long' : 'sf-stray');
      b.type = 'button';
      b.setAttribute('aria-label', T.line.say);
      b.append(icon('logo'), el('span', 'sf-stray-t', T.line.title), el('span', 'sf-stray-do', T.cover.show));
      b.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        opened.add(keyOf(u, S));
        uncover(u);
      });
      u.appendChild(b);
    }
    function uncover(u) {
      u.querySelectorAll('.sf-stray').forEach((x) => x.remove());
      delete u.dataset.sfStray;
    }
    function check(n, S) {
      const was = n.closest('[data-sf-stray]');
      const top = was || n;
      if (top.closest(S)) return;
      const t = textOf(top, S);
      if (was && (!words(t) || typing(was, S))) uncover(was);
      shots(n);
      if (t.length > 2 && words(t)) find(top, S);
    }

    // ---------- 画像の一覧（メディア欄・検索の画像） ----------
    const SHOT = 'a[href*="/photo/"], a[href*="/video/"]';
    const SHOT_PATH = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/(photo|video)\//;
    // その投稿の画像を隠す理由。隠さないなら null（投稿の本文がないので、投稿者と、これまでの判定で決める）
    function whyHidden(path) {
      const m = SHOT_PATH.exec(path || '');
      const c = host.ctx();
      if (!m || !on() || host.isOpen(m[2])) return null;
      const r = host.resultOf(m[2]);
      if (r && r.action !== SHOW) return r.reason;
      // 引用元なし・画像ありの投稿として、いまの強さで判定する
      const v = SF.judge({ id: m[2], text: '', handle: m[1].toLowerCase(), displayName: '', hasMedia: true }, Object.assign({}, c, { cache: null }));
      return v.action === SHOW ? null : v.reason;
    }
    function shots(n) {
      const list = n.matches(SHOT) ? [n] : n.firstElementChild ? n.querySelectorAll(SHOT) : [];
      for (const a of list) {
        if (a.closest(host.sel().article)) continue;
        if (whyHidden(a.pathname)) a.dataset.sfShot = 'hide';
        else if (a.dataset.sfShot) delete a.dataset.sfShot;
      }
    }

    // ---------- 拡大表示 ----------
    // 絵は img のほか、となりの div の背景（旧 X）にも描かれる。画像の置き場（CDN）で見分けるので、画面の作りが変わっても効く。
    // 投稿の中の絵は content.js が見る。スタイルは隠すあいだだけ足す
    const VEIL =
      ':is(img[src*="twimg.com/media/"], img[src*="_video_thumb/"], [style*="twimg.com/media/"], [style*="_video_thumb/"], video, [data-testid="swipe-to-dismiss"]):not(article *) { visibility: hidden !important; }';
    let card = null;
    let veil = null;
    let veilTimer = 0;
    function viewer() {
      const why = whyHidden(location.pathname);
      if (card) card.remove();
      card = null;
      clearTimeout(veilTimer);
      const at = SHOT_PATH.exec(location.pathname);
      if (!why) {
        // 「表示する」を押した・オフにしたときはすぐ見せる。閉じたときは、X が絵を片付けるまで少し待つ（消える途中の絵を見せない）
        if (!on() || (at && host.isOpen(at[2]))) dropVeil();
        else if (veil) veilTimer = setTimeout(dropVeil, 400);
        return;
      }
      if (!veil) {
        veil = el('style');
        veil.dataset.sf = 'viewer';
        veil.textContent = VEIL;
        html.appendChild(veil);
      }
      const id = at[2];
      const pic = T.media.reason[why]; // 画像だけを隠す理由（それ以外は、投稿ごと隠している）
      card = ticket(pic ? T.media.title(at[3] === 'video') : T.cover.title, pic || T.cover.reason[why] || '', 0, [
        button(T.cover.peek, () => host.peek(id, why), 'small'),
        button(T.cover.show, () => host.reveal(id, why), 'small'),
      ]);
      card.classList.add('sf-viewer-card');
      html.appendChild(card);
    }
    function dropVeil() {
      if (veil) veil.remove();
      veil = null;
    }

    // ---------- タブの題名 ----------
    let masked = null; // 自分で書いた題名
    let real = null; // 隠す前の題名
    let realOf = ''; // real は、どの投稿のページで書かれたか（投稿のページでなければ ''）
    let secret = false; // real を、隠した投稿の題名として伏せたか（その投稿を開くか、X が別の題名を書くまで、どの画面でも伏せる）
    const openPost = () => (POST.exec(location.pathname) || [])[2] || '';
    const COUNT = /^\(\d+\+?\) /; // 題名の頭に付く、通知の数
    // 前の版が伏せていた題名を引き継ぐ（stop）
    if (html.dataset.sfTitle !== undefined) {
      masked = document.title;
      real = html.dataset.sfTitle;
      realOf = html.dataset.sfTitleOf || '';
      secret = !!realOf;
      delete html.dataset.sfTitle;
      delete html.dataset.sfTitleOf;
    }
    // 開いている投稿を画面で隠しているかに合わせる。まだ画面にないときは、題名の文字と投稿者で決める
    function titleHidden() {
      if (!on()) return false;
      const m = POST.exec(location.pathname);
      if (m && host.isOpen(m[2])) return false;
      // 判定し直すのを待っている投稿（data-sf-done がない）でも、前の判定で決める。裏のタブでは、戻るまで判定し直さない
      const a = m && document.querySelector(`[data-sf-key="${m[2]}"][data-sf-action]`);
      const me = host.ctx().me;
      const mine = a && me && (m[1].toLowerCase() === me || a.dataset.sfH === me) && a.dataset.sfAction !== HIDE; // 自分の投稿は、語があっても隠さない
      if (words(real) && !mine) return true;
      if (!m) return false;
      if (a && (a.dataset.sfAction === HIDE || host.fresh(a))) return a.dataset.sfAction === HIDE;
      // まだ判定していない投稿と、判定し直すのを待っている投稿（裏のタブで、傘をひらいた・人を登録したとき）は、いまの設定で確かめる
      const post = (a && SF.extract(a, host.sel())) || unjudged(m[2]) || { id: m[2], text: SF.normalize(real), handle: m[1].toLowerCase(), displayName: '', hasMedia: false };
      return SF.judge(post, Object.assign({}, host.ctx(), { cache: null })).action === HIDE;
    }
    // 裏で開いたタブでは、投稿が届いても、見るまで判定しない。届いていれば、その中身で決める
    // （題名の文字だけでは、「ひかる@Tiamat」のような名前や、「ネタバレ」とだけ書いた 1 行目が分からない）
    function unjudged(id) {
      const sel = host.sel();
      const seen = new Set();
      for (const n of document.querySelectorAll(`[href*="/status/${id}"], [data-href*="/status/${id}"]`)) {
        const a = n.closest(sel.article) || n.querySelector(sel.article);
        if (!a || seen.has(a)) continue;
        seen.add(a);
        const info = SF.extract(a, sel);
        if (info.id === id) return info;
      }
      return null;
    }
    // 裏のタブに中身が届いた: 開いた投稿の題名が、まだ出たままなら、見直す
    const late = () => masked === null && POST.test(location.pathname) && title();
    function title() {
      const id = openPost();
      const now = document.title;
      // さっきと違えば、X が書いた題名。通知の数だけが変わったときは、まだ前の画面の題名のまま
      if (now !== (masked === null ? real : masked)) {
        if (real === null || now.replace(COUNT, '') !== real.replace(COUNT, '')) {
          realOf = id;
          secret = false;
        }
        real = now;
      }
      if (!real) return;
      // 画面を移っても、X が書き直すまで、題名は前の投稿のまま。伏せていたなら、移った先で決めずに伏せておく
      const left = realOf !== id && on() && !host.isOpen(realOf) && (secret || (host.resultOf(realOf) || {}).action === HIDE);
      const hidden = titleHidden();
      if (realOf === id && !host.isOpen(id)) secret = hidden;
      if (left || hidden) {
        masked = (COUNT.exec(real) || [''])[0] + T.line.tab; // 通知の数は残す
        if (document.title !== masked) document.title = masked;
      } else if (masked !== null) {
        masked = null;
        if (document.title !== real) document.title = real;
      }
    }

    let path = null;
    // 画面が切り替わったか（X は読み込み直さない）。切り替わっていれば、題名と拡大表示を合わせる
    function url() {
      if (location.pathname === path) return;
      const from = path;
      path = location.pathname;
      if (from !== null && MINE.test(from) && !mine()) dirty.add(html);
      viewer();
      title();
    }

    // まとめて確かめる。left: まだ時間があるか。残りがあれば true
    function run(left) {
      url();
      if (!on() || mine()) dirty.clear();
      const S = dirty.size ? skip() : '';
      for (const n of dirty) {
        dirty.delete(n);
        if (n.isConnected) check(n, S);
        if (!left()) break;
      }
      return dirty.size > 0;
    }
    // 登録した人・隠した投稿が変わった: 画像の一覧・拡大表示・題名を合わせる
    function recheck() {
      shots(html);
      viewer();
      title();
    }
    // 語・強さが変わった: 全部見直す（オフなら全部もどす）
    function refresh() {
      const S = skip();
      document.querySelectorAll('[data-sf-stray]').forEach((u) => {
        if (!on() || !words(textOf(u, S))) uncover(u);
      });
      dirty.add(html);
      recheck();
    }
    // 入力欄に文字を打った: 書いている文を先に隠していたら、もどす
    function typed() {
      const list = document.querySelectorAll('[data-sf-stray]');
      if (!list.length) return;
      const S = skip();
      list.forEach((u) => typing(u, S) && uncover(u));
    }
    // その投稿の出し方が変わった。開いている投稿なら、題名と拡大表示も合わせる（ほかの投稿では何もしない）
    function sync(id) {
      if (id !== realOf && !location.pathname.includes(id)) return;
      title();
      viewer();
    }
    // 「表示する」「5 秒だけ見る」: 画像の一覧も合わせる
    function changed(id) {
      sync(id);
      document.querySelectorAll(`a[href*="/status/${id}/"]`).forEach(shots);
    }
    // やめる（新しい版に交代する）: 足したものをもどす
    function stop() {
      document.querySelectorAll('[data-sf-stray]').forEach(uncover);
      document.querySelectorAll('[data-sf-shot]').forEach((a) => delete a.dataset.sfShot);
      if (card) card.remove();
      card = null;
      clearTimeout(veilTimer);
      dropVeil();
      // 伏せた題名は、新しい版が受け取る（もどすと、設定を読み終えるまで、隠した投稿の文がタブに出る）
      if (masked !== null && document.title === masked) {
        html.dataset.sfTitle = real;
        html.dataset.sfTitleOf = secret ? realOf : '';
      }
      masked = null;
    }

    // ここで何か起きても、投稿の判定は止めない（止まると、判定前の投稿が消えたままになる）。だまって失敗しないよう、1 度だけ記録に残す
    const failed = new Set();
    const safe = (name, fn) => (...a) => {
      try {
        return fn(...a);
      } catch (e) {
        if (!failed.has(name)) console.warn(`[spoiler-umbrella] 投稿の外の見張り（${name}）が失敗しました`, e);
        failed.add(name);
        return undefined;
      }
    };
    // touch: 投稿の外で足された・変わった要素（監視から）
    const api = { url, title, late, mine, touch: (n) => dirty.add(n), run, recheck, refresh, typed, sync, changed, stop };
    return Object.fromEntries(Object.entries(api).map(([k, fn]) => [k, safe(k, fn)]));
  };
})(globalThis);
