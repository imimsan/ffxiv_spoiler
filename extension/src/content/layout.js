// X の投稿の中で、名前の行・列を見つけ、案内や帯を置く場所を決める（状態は「投稿の外に置き直した帯」だけ）。
// 画面の目印（sel）は遠隔設定で変わるので、呼ぶ側から受け取る。content.js から使う
(function (root) {
  const SF = root.SF || (root.SF = {});

  // 投稿の下に置き直した帯（投稿の中に置くと X の作りによってはボタンの行と重なったため）
  const barsOutside = new Map();
  // その投稿のもの（引用や返信として中に入っている、別の投稿のものではない）
  const ownOf = (article, sel) => (n) => n.closest(sel.article) === article;

  // 帯を置く。投稿の操作の行（返信・いいねなど）が見つかれば、その行のすぐ下（同じ列の中）に置く。
  // 以前は投稿の末尾に足していたが、本物の X では帯が操作の行と同じ高さに重なることがあった（2026-12-20 報告）。
  // 置いたあとに 1 度だけ測り、操作の行と重なっているか、投稿からはみ出していれば、投稿のすぐ下（外）に置き直す
  // 投稿を開いたページでは、操作の行が横並びの箱や高さの決まった箱に入っていることがあり、行のすぐ後ろに足すと
  // 帯が見えなかった（2026-12-21 報告「開いた状態で 5 秒だけ見るを押すと帯が出ない」）。
  // そこで、名前の行と同じ列（カバーを置く列。開いたページでもカバーは見えている）の子のうち、操作の行を含むもののすぐ下に置く。
  // 列が見つからないときは、これまでどおり操作の行のすぐ後ろか、投稿の末尾
  function attachBar(article, bar, handle, sel) {
    article.dataset.sfBar = '1';
    const group = [...article.querySelectorAll('[role="group"]')].find(ownOf(article, sel));
    const hc = group ? headCol(article, handle, sel) : null;
    let anchor = null;
    if (hc && hc.col !== article && hc.col.contains(group) && !hc.row.contains(group)) {
      anchor = group;
      while (anchor.parentElement !== hc.col) anchor = anchor.parentElement;
    } else if (group && group.parentElement && group.parentElement !== article) anchor = group;
    if (anchor && !anchor.closest('[data-sf-conceal]')) {
      bar.classList.add('sf-in-col');
      anchor.after(bar);
    } else {
      article.appendChild(bar);
    }
    requestAnimationFrame(() => fixBar(article, bar, group));
  }
  // 帯を、カバーのあった場所に置く: 投稿を隠していたなら名前の行のすぐ下、画像を隠していたなら画像のすぐ下。
  // 場所が見つからないときは、これまでどおり操作の行の下（attachBar）
  function placeBar(article, bar, handle, sel, where) {
    const hc = headCol(article, handle, sel);
    let anchor = hc && hc.row; // 投稿を開いたページでは、名前の行や本文が、投稿のすぐ下にじかに並ぶこともある
    if (anchor && where === 'media') {
      const mine = [...article.querySelectorAll(sel.media)].filter(ownOf(article, sel));
      const m = mine.filter((n) => !SF.inQuote(n, article)).pop() || mine.pop(); // 引用の画像より、投稿の画像を先に
      anchor = null;
      if (m && hc.col.contains(m)) {
        anchor = m;
        while (anchor.parentElement !== hc.col) anchor = anchor.parentElement;
      }
    }
    if (!anchor) return attachBar(article, bar, handle, sel);
    article.dataset.sfBar = '1';
    bar.classList.add('sf-in-col');
    if (where !== 'media') bar.classList.add('sf-top');
    anchor.after(bar);
    const group = [...article.querySelectorAll('[role="group"]')].find(ownOf(article, sel));
    requestAnimationFrame(() => fixBar(article, bar, group));
  }
  // カバーを 1 枚ずつ置く枠: 投稿の画像のまとまりと、引用の中の画像のまとまり。
  // 画像が並ぶときは全部を囲むいちばん内側の箱（本文や名前を含まないときだけ）。見つからなければ 1 枚ずつ
  // X は切り抜いた画像を、負の余白（margin）で枠より大きくして置く。その中に置くと札が枠の外に出て切れるので、外側の枠に置く
  function frameOf(m, article) {
    const p = m.parentElement;
    const s = m.style;
    const cropped = [s.marginTop, s.marginRight, s.marginBottom, s.marginLeft].some((v) => v.startsWith('-'));
    return cropped && p !== article && [...p.children].every((n) => n === m || n.matches('.sf-mcover')) ? p : m;
  }
  function coverHosts(article, sel) {
    const all = [...article.querySelectorAll(sel.media)].filter((m) => !m.parentElement.closest(sel.media));
    const hosts = [];
    for (const quoted of [false, true]) {
      const media = all.filter((m) => SF.inQuote(m, article) === quoted);
      if (media.length < 2) {
        hosts.push(...media.map((m) => frameOf(m, article)));
        continue;
      }
      let box = media[0].parentElement;
      while (box && box !== article && !media.every((m) => box.contains(m))) box = box.parentElement;
      if (box && box !== article && !box.querySelector(`${sel.text}, ${sel.user}, [role="group"]`)) hosts.push(box);
      else hosts.push(...media.map((m) => frameOf(m, article)));
    }
    return hosts;
  }
  // 帯が、囲んでいる箱からはみ出して切れていないか（投稿の中の、はみ出しを隠す箱だけ見る）
  function clippedBar(article, bar, b) {
    for (let p = bar.parentElement; p && p !== article && article.contains(p); p = p.parentElement) {
      const r = p.getBoundingClientRect();
      if (b.bottom <= r.bottom + 1 && b.top >= r.top - 1 && b.right <= r.right + 1 && b.left >= r.left - 1) continue;
      const cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') return true;
    }
    return false;
  }
  function fixBar(article, bar, group) {
    if (!bar.isConnected || !article.isConnected) return;
    const b = bar.getBoundingClientRect();
    const a = article.getBoundingClientRect();
    const g = group && group.isConnected ? group.getBoundingClientRect() : null;
    const overlap = !!(g && g.height && b.top < g.bottom - 1 && b.bottom > g.top + 1);
    const outside = b.height > 0 && (b.bottom > a.bottom + 1 || b.top < a.top - 1);
    // 置いたのに大きさがない（見えない箱の中）・箱からはみ出して切れている。投稿そのものに大きさがないとき（まだ描かれていない）は見ない
    const unseen = (a.width > 0 && a.height > 0 && (!b.width || !b.height)) || clippedBar(article, bar, b);
    if (!overlap && !outside && !unseen) return;
    const parent = article.parentElement;
    if (!parent) return;
    bar.classList.remove('sf-in-col');
    bar.classList.add('sf-bar-out');
    article.after(bar);
    barsOutside.set(article, bar);
  }

  // 隠した投稿でも、だれの投稿かわかるように、アイコンと名前の行は残して、その下（本文・画像・引用・カード・操作の行）を消す
  // （2026-12-20 決定。名前にネタバレ語を入れている人の、その語は見える）。
  // 名前の行から親をたどり、本文などを含む列の直前まで上がった要素を「名前の行」とし、その後ろの兄弟に目印を付ける。
  // 見つからないとき（X の作りが変わったときなど）は false を返し、これまでどおり投稿をまるごと隠す
  const OUR_PARTS_RE = /(^|\s)sf-(ph|menu-btn|menu|mediabar|revealbar|mcover)(\s|$)/;
  // 名前の行の手がかり。いつもの目印（sel.user）がないとき（新しい X の詳細ページは、名前と @ が 2 行に分かれ、
  // タイムラインの目印が付いていないらしい。2026-12-20 報告）は、投稿者のページへのリンク（アイコンの中のものは除く）、アイコンの順に探す
  function findHead(article, handle, sel) {
    const own = ownOf(article, sel);
    // 引用された投稿の名前の行・リンク・アイコンは、手がかりにしない。投稿を開いたページでは外側の名前の行に目印がなく、
    // 引用の名前の行を「残す行」と取り違えて、引用の本文と画像がそのまま見えていた（2026-12-21 報告）
    const notBody = (n) => own(n) && !n.closest(sel.text) && !SF.inQuote(n, article);
    const user = [...article.querySelectorAll(sel.user)].find(notBody);
    if (user) return user;
    const AVATAR = '[data-post-avatar], [data-testid="Tweet-User-Avatar"]';
    if (handle) {
      const h = '/' + handle.toLowerCase();
      const link = [...article.querySelectorAll('a[href]')].find(
        (a) => notBody(a) && !a.closest(AVATAR) && (a.getAttribute('href') || '').toLowerCase() === h
      );
      if (link) return link;
    }
    return [...article.querySelectorAll(AVATAR)].find(notBody) || null;
  }
  // 名前の行（row）と、それを含む列（col。本文・画像・引用・操作の行が並ぶ）を探す。見つからなければ null
  function headCol(article, handle, sel) {
    const own = ownOf(article, sel);
    const user = findHead(article, handle, sel);
    if (!user) return null;
    const body = [...article.querySelectorAll(`${sel.text}, ${sel.media}, [role="group"]`)].find(
      (n) => own(n) && !user.contains(n) && !n.contains(user)
    );
    if (!body) return null;
    let row = user;
    while (row.parentElement && row.parentElement !== article && !row.parentElement.contains(body)) row = row.parentElement;
    const col = row.parentElement;
    if (!col || !col.contains(body)) return null;
    return { row, col };
  }
  function concealBody(article, handle, sel) {
    const hc = headCol(article, handle, sel);
    // 名前の行が投稿のすぐ下にあるとき（詳細ページの先頭の投稿など）は、投稿の子のうち名前の行より後ろを消す
    if (!hc) return null;
    const { row, col } = hc;
    let after = false;
    let n = 0;
    for (const c of col.children) {
      if (c === row) after = true;
      else if (after && !OUR_PARTS_RE.test(c.className || '')) {
        if (c.dataset.sfConceal !== '1') c.dataset.sfConceal = '1';
        n++;
      }
    }
    if (!n) return null;
    if (row.dataset.sfHeadrow !== '1') row.dataset.sfHeadrow = '1';
    return row;
  }

  // 投稿の外に置き直した帯が、まだ画面にあるか
  const hasOutsideBar = (article) => !!barsOutside.get(article) && barsOutside.get(article).isConnected;

  // 投稿の外に置き直した帯があれば外す（投稿を作り直すとき）
  function removeOutsideBar(article) {
    const out = barsOutside.get(article);
    if (!out) return;
    out.remove();
    barsOutside.delete(article);
  }

  // X が投稿の要素ごと消す・作り直すと、外に置いた帯だけが残る。それも外す
  function sweepBars() {
    for (const article of [...barsOutside.keys()]) if (!article.isConnected) removeOutsideBar(article);
  }

  // 付けた目印（消す部分・名前の行）を外す
  function clearConceal(article) {
    article.querySelectorAll('[data-sf-conceal]').forEach((n) => delete n.dataset.sfConceal);
    article.querySelectorAll('[data-sf-headrow]').forEach((n) => delete n.dataset.sfHeadrow);
  }

  SF.layout = { ownOf, findHead, headCol, concealBody, clearConceal, attachBar, placeBar, coverHosts, hasOutsideBar, removeOutsideBar, sweepBars };
})(globalThis);
