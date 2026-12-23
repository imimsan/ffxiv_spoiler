// ようこそ: 1 問ずつ 3 画面（デザイン案 B・仕様 2.16）
(async function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  $('title').textContent = SF.CONFIG.APP_NAME;
  document.querySelectorAll('.pin-name').forEach((e) => (e.textContent = SF.CONFIG.APP_NAME));
  document.title = `ようこそ | ${SF.CONFIG.APP_NAME}`;
  $('privacy').href = new URL('privacy.html', SF.CONFIG.SITE_URL).toString();
  $('guide').href = new URL('guide.html', SF.CONFIG.SITE_URL).toString();
  $('guide2').href = $('guide').href;

  // ---- 1. 強さ（説明は shared/config.js の LEVELS 1 か所から。仕様 2.23） ----
  const PRESETS = SF.LEVEL_PRESETS.map((p) => (p.v === 3 ? Object.assign({ tag: 'おすすめ' }, p) : p));
  let shown = 0; // いま選ばれて見えている強さ
  function drawLevel(level) {
    shown = level;
    SF.renderChoices($('choices'), PRESETS, level, choose, { cls: 'choice', key: 'level' });
    SF.renderLevelSegment($('levels'), level, choose);
    if (level === 2 || level === 4) $('fine').open = true;
    drawTry(level);
  }
  async function choose(v) {
    drawLevel((await SF.saveSettings({ level: v })).level);
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  // 見本の写真。横に長い枠（およそ 7:1）に合わせた小さな絵
  const photo = (inner) =>
    `center / cover no-repeat url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 60" preserveAspectRatio="xMidYMid slice">${inner}</svg>`)}")`;
  const PHOTO = {
    // 夜明けの山なみ
    view: photo('<defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#5b7fc0"/><stop offset=".62" stop-color="#c9d3ee"/><stop offset="1" stop-color="#f7dcc4"/></linearGradient></defs><rect width="420" height="60" fill="url(#s)"/><circle cx="306" cy="17" r="6.5" fill="#fff" opacity=".92"/><path d="M0 47 44 27l30 13 46-27 52 27 34-14 40 18 62-25 48 22 64-17v50H0z" fill="#8fa3d2"/><path d="M0 55q56-13 112-4t118-3 104 1 86-6v17H0z" fill="#4b629f"/>'),
    // 皿にのせたオムライス
    omelette: photo('<rect width="420" height="60" fill="#ecdccb"/><ellipse cx="210" cy="36" rx="88" ry="25" fill="#c9b39c" opacity=".55"/><ellipse cx="210" cy="32" rx="88" ry="25" fill="#fff"/><ellipse cx="210" cy="31" rx="70" ry="18" fill="#eef0f3"/><path d="M152 31q8-23 58-23t58 23q-8 15-58 15t-58-15z" fill="#f6c43c"/><path d="M164 24q12-11 44-11 26 0 42 8" fill="none" stroke="#fbe08a" stroke-width="4" stroke-linecap="round"/><path d="m172 28 10-7 9 10 10-11 9 11 10-11 9 11 10-10 9 7" fill="none" stroke="#c83a2a" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="278" cy="38" r="5" fill="#5d9a4a"/><circle cx="285" cy="34" r="4" fill="#79b35f"/>'),
  };

  // 見本のタイムライン。語も人もすべて架空。隠すかどうかは X の上と同じ判定（SF.judge）で決める
  const TRY = [
    { h: 'mog_example', name: 'もぐ', text: 'ヴァルドが最後にあんなことになるなんて', av: '#7C9CE6' },
    { h: 'kotori_example', name: 'ことり@Tiamat', text: '今日のスクショ！', av: '#E6A8C4', pic: PHOTO.view },
    { h: 'sora_example', name: 'そら', text: 'FF14 のメンテ、朝までだって', av: '#8FC7B5' },
    { h: 'neko_example', name: 'ねこごはん', text: 'オムライス、卵がうまく巻けた', av: '#E9C46A', pic: PHOTO.omelette },
  ];
  const TRY_STATE = {
    spoilerWords: [SF.normalize('ヴァルド')], relatedWords: [SF.normalize('FF14')], ignoredWords: new Set(),
    sharedAuthors: new Set(), manualAuthors: {}, worlds: ['Tiamat'], // ことりは、名前の「@Tiamat」から自動で見つかる人
  };
  function drawTry(level) {
    let hidden = 0;
    const rows = TRY.map((t) => {
      const r = SF.judge({ id: '', text: SF.normalize(t.text), handle: t.h, displayName: t.name, hasMedia: !!t.pic }, Object.assign({ level }, TRY_STATE));
      if (r.action !== SF.ACTION.SHOW) hidden++;
      const li = el('li');
      const av = el('span', 'av');
      av.style.background = t.av;
      const who = el('div', 'who', `${t.name} `);
      who.appendChild(el('span', null, `@${t.h}`));
      li.append(av, who);
      if (r.action === SF.ACTION.HIDE) {
        li.appendChild(cover('ネタバレの可能性があります', t.pic && 'all'));
        return li;
      }
      li.appendChild(el('p', 'txt', t.text));
      if (t.pic) {
        const pic = el('div', 'pic');
        pic.style.background = t.pic;
        if (r.action === SF.ACTION.BLUR_MEDIA) pic.appendChild(cover('画像を隠しています'));
        li.appendChild(pic);
      }
      return li;
    });
    $('try').replaceChildren(...rows);
    $('try-count').replaceChildren(`${TRY.length} 件のうち`, el('i', null, String(hidden)), '件をはじきます');
  }
  function cover(text, cls) {
    const c = el('div', `cov ${cls || ''}`);
    c.append(SF.dom.icon('logo'), el('span', null, text));
    return c;
  }

  // ---- 2. 押して試せる見本（例の語はすべて架空） ----
  // カバーも帯も傘のボタンも、X の上と同じ部品（content/dom.js・texts.js・content.css）で描く。見た目がずれない
  const demo = $('demo');
  const D = SF.dom;
  const T = SF.TEXT;
  const html = document.documentElement;
  const samePalette = () => (html.dataset.sfPalette = html.dataset.palette);
  samePalette();
  new MutationObserver(samePalette).observe(html, { attributes: true, attributeFilter: ['data-palette'] });
  const DEMO = { name: 'もぐ', h: 'mog_example', before: 'まさか', word: 'ヴァルド', after: 'が最後にあんなことになるなんて' };
  let peekTimer = null;
  function drawPost(...parts) {
    clearTimeout(peekTimer);
    const av = el('span', 'av');
    av.style.background = '#7C9CE6';
    const who = el('div', 'who', `${DEMO.name} `);
    who.appendChild(el('span', null, `@${DEMO.h}・2時間`));
    demo.replaceChildren(av, who, ...parts);
  }
  // 開いた投稿: 本物と同じく、もとになった語に色を付け、名前の行の右端に傘のボタンを出す
  function drawOpened(bar) {
    const text = el('p', 'txt', DEMO.before);
    text.append(el('mark', null, DEMO.word), DEMO.after);
    drawPost(bar, text);
    const umb = el('button', 'demo-umb');
    umb.type = 'button';
    umb.setAttribute('aria-label', 'ネタバレが見えた（この投稿を隠す）');
    umb.appendChild(D.icon('umbrella'));
    umb.addEventListener('click', drawHidden);
    demo.appendChild(umb);
  }
  function drawHidden() {
    drawPost(D.cover(T.cover.title, T.cover.reason.spoiler, 1, [
      D.button(T.cover.peek, drawPeek, 'small'),
      D.button(T.cover.show, drawShown, 'small'),
    ]));
  }
  function drawShown() {
    drawOpened(D.openBar(D.icon('closed'), T.opened.marked.spoiler, '', [D.button(T.opened.rehide, drawHidden, 'small')]));
  }
  function drawPeek() {
    const count = el('span', 'sf-count');
    count.setAttribute('aria-hidden', 'true');
    drawOpened(D.openBar(count, T.peek.title, T.opened.marked.spoiler, [
      D.button(T.peek.keep, drawShown, 'small'),
      D.button(T.peek.hideNow, drawHidden, 'small'),
    ]));
    let left = 5;
    const tick = () => {
      if (!left) return drawHidden();
      count.textContent = String(left--);
      peekTimer = setTimeout(tick, 1000);
    };
    tick();
  }
  drawHidden();
  drawLevel((await SF.getSettings()).level);

  // ---- 画面の切り替え ----
  let step = 1;
  function go(n) {
    step = Math.max(1, Math.min(3, n));
    document.querySelectorAll('.step').forEach((s) => s.classList.toggle('hidden', Number(s.dataset.step) !== step));
    $('step-label').textContent = `${step} / 3`;
    $('bar').style.width = `${(step / 3) * 100}%`;
    $('back').classList.toggle('hidden', step === 1);
    $('next').classList.toggle('hidden', step === 3);
    $('later').classList.toggle('hidden', step === 3);
    const h = document.querySelector(`.step[data-step="${step}"] h1`);
    if (h) {
      h.tabIndex = -1;
      h.focus({ preventScroll: true });
    }
    scrollTo({ top: 0, behavior: 'instant' });
  }
  $('next').addEventListener('click', async () => {
    // 選ばれて見えている強さのまま進んだら、それを選んだことにする（あとで初期の強さが変わっても、つられて変わらないように）
    if (step === 1 && shown > 0) await SF.saveSettings({ level: shown });
    go(step + 1);
  });
  $('back').addEventListener('click', () => go(step - 1));
  $('later').addEventListener('click', () => go(3));
  go(1);
})();
