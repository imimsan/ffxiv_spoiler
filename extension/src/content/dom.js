// X のページに足す部品（要素・ボタン・アイコン）を作る小さな道具。状態は持たない。content.js から使う
(function (root) {
  const SF = root.SF || (root.SF = {});

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  // tag: だれに届くかの札（「自分だけ」「みんなに報告」「記録だけ」）。名前のうしろに小さく出す
  // tip: 押すと何が起きるかの説明。カーソルを合わせたときとキーボードで移ったときに、CSS だけで出す（読み上げにも渡す）
  // say: 見れば分かるボタンの説明。画面には出さず、読み上げにだけ渡す
  function button(label, onClick, variant, { tag, tip, say } = {}) {
    const b = el('button', 'sf-btn' + (variant ? ' sf-' + variant : ''), label);
    b.type = 'button';
    if (tag) b.appendChild(el('span', 'sf-tag', `（${tag}）`));
    if (tip) b.dataset.sfTip = tip;
    if (tip || say) b.setAttribute('aria-description', tip || say);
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

  // ---------- アイコン（Trusted Types の影響を受けないよう createElementNS で作る） ----------

  // 隠した投稿の案内に出す傘の印（ガラスのデザイン。2026-12-21）。ポップアップや設定の画面の印と同じ形
  const LOGO_DOME = 'M2.5 12.5a9.5 9.5 0 0 1 19 0q-2.4-1.9-4.75 0-2.4-1.9-4.75 0-2.4-1.9-4.75 0-2.4-1.9-4.75 0z';
  const LOGO_SHAFT = 'M12 12.5V19a2 2 0 0 0 4 0M12 1.8V3';
  const CLOSED_DOME = 'M12 2.6 8.6 15.6Q10.3 17 12 15.8 13.7 17 15.4 15.6z';
  const CLOSED_SHAFT = 'M12 15.8v3.6a1.8 1.8 0 0 0 3.6 0M12 1.2v1.6';
  const ICONS = {
    // 目に斜線
    eyeOff:
      'M12 6c3.8 0 7.1 2.2 8.9 5.5a1 1 0 0 1 0 1C20.3 13.6 19.5 14.6 18.6 15.4l-1.4-1.4c.7-.6 1.3-1.3 1.7-2-1.5-2.4-4-4-6.9-4-.7 0-1.4.1-2 .3L8.4 6.7C9.5 6.2 10.7 6 12 6zM3.7 2.3l18 18-1.4 1.4-3.3-3.3c-1.5.7-3.2 1.1-5 1.1-3.8 0-7.1-2.2-8.9-5.5a1 1 0 0 1 0-1c.8-1.4 1.9-2.7 3.2-3.7L2.3 3.7l1.4-1.4zm3.9 6.7c-.9.7-1.7 1.6-2.3 2.5 1.5 2.4 4 4 6.9 4 1.2 0 2.3-.3 3.4-.7l-1.7-1.7c-.5.2-1.1.4-1.7.4a3 3 0 0 1-3-3c0-.6.2-1.2.4-1.7L7.6 9z',
    // 傘（アイコンと同じ形）
    umbrella:
      'M11 1.5h2v1.6c4.9.5 8.6 4.3 9 8.9-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0-.6-.5-1.3-.7-2.2-.7V19a3 3 0 0 1-6 0v-.5h2v.5a1 1 0 0 0 2 0v-7.7c-.9 0-1.6.2-2.2.7-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0 .4-4.6 4.1-8.4 9-8.9V1.5z',
    // 旗
    flag: 'M5 2h2v1h11.5l-2.7 5 2.7 5H7v9H5V2zm2 3v6h8.1l-1.6-3 1.6-3H7z',
    // 人＋
    userPlus: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM2 20c0-3.3 3.6-6 8-6s8 2.7 8 6h-2c0-2-2.7-4-6-4s-6 2-6 4H2zm17-11V6h2v3h3v2h-3v3h-2v-3h-3V9h3z',
    // 人ー
    userMinus: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0-6a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM2 20c0-3.3 3.6-6 8-6s8 2.7 8 6h-2c0-2-2.7-4-6-4s-6 2-6 4H2zm14-11h8v2h-8V9z',
    // 戻す
    undo: 'M7.8 7H14a6 6 0 1 1 0 12H6v-2h8a4 4 0 1 0 0-8H7.8l2.6 2.6L9 13 4 8l5-5 1.4 1.4L7.8 7z',
    // 画像
    image: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 2v9.6l4-4 4 4 3-3 5 5V6H4zm11 3.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z',
  };

  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path');
    const drawn = { logo: [LOGO_DOME, LOGO_SHAFT], closed: [CLOSED_DOME, CLOSED_SHAFT] }[name];
    path.setAttribute('d', drawn ? drawn[0] : ICONS[name]);
    svg.appendChild(path);
    if (drawn) {
      // 柄は線で描く（塗らない）。色は文字の色に合わせる
      const shaft = document.createElementNS(NS, 'path');
      shaft.setAttribute('d', drawn[1]);
      shaft.setAttribute('fill', 'none');
      shaft.setAttribute('stroke', 'currentColor');
      shaft.setAttribute('stroke-width', '1.8');
      shaft.setAttribute('stroke-linecap', 'round');
      svg.appendChild(shaft);
    }
    return svg;
  }

  // ---------- カバーと帯（X の上でも、ようこそ画面の見本でも、同じ部品で描く） ----------

  const disc = (mark) => {
    const d = el('div', 'sf-ph-icon');
    d.appendChild(mark);
    return d;
  };
  const words = (title, sub) => {
    const b = el('div', 'sf-ph-body');
    b.appendChild(el('div', 'sf-ph-title', title));
    if (sub) b.appendChild(el('div', 'sf-ph-reason', sub));
    return b;
  };
  const row = (buttons) => {
    const a = el('div', 'sf-ph-actions');
    a.append(...buttons);
    return a;
  };
  // 読み上げでは「メモ」として伝える。role="group" は、X の操作の行（返信・いいね）を探す目印なので使わない
  function note(cls, name) {
    const n = stopClicks(el('div', cls));
    n.setAttribute('role', 'note');
    if (name) n.setAttribute('aria-label', name);
    return n;
  }

  // 隠した投稿のカバー（1 段）。view: 眺めの 3 通り（0〜2）
  function cover(title, reason, view, buttons) {
    const c = note(`sf-ph sf-v${view}`);
    c.append(disc(icon('logo')), words(title, reason), row(buttons));
    return c;
  }
  // 画像・動画の枠の中に敷くカバー。小さな枠では、CSS（@container）が文字を消して、ボタン look を傘の丸だけにする
  function mediaCover(title, reason, view, look, show) {
    const c = note(`sf-mcover sf-v${view}`, title);
    look.classList.add('sf-look');
    look.title = look.textContent;
    const card = el('div', 'sf-card');
    card.append(disc(icon('logo')), words(title, reason), row([look, show]));
    c.appendChild(card);
    return c;
  }
  // 開いた投稿の帯: 丸（残りの秒・たたんだ傘）、ひとこと、ボタン
  function openBar(mark, title, sub, buttons) {
    const bar = note('sf-revealbar', title);
    const msg = el('div', 'sf-msg');
    msg.appendChild(el('div', 'sf-msg-main', title));
    if (sub) msg.appendChild(el('div', 'sf-ph-reason', sub));
    bar.append(disc(mark), msg, row(buttons));
    return bar;
  }
  // 「まちがいなら」の段（2 段目）。直すボタンがなければ足さない
  function withFix(box, label, buttons) {
    if (!buttons.length) return box;
    const f = el('div', 'sf-fix');
    f.append(el('span', 'sf-fix-label', label), ...buttons);
    box.appendChild(f);
    return box;
  }

  SF.dom = { el, button, stopClicks, icon, disc, words, row, cover, mediaCover, openBar, withFix };
})(globalThis);
