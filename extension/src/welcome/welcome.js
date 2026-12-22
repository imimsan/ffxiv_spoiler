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

  // 見本のタイムライン。語も人もすべて架空。隠すかどうかは X の上と同じ判定（SF.judge）で決める
  const TRY = [
    { h: 'mog_example', name: 'もぐ', text: 'ヴァルドが最後にあんなことになるなんて', av: '#7C9CE6' },
    { h: 'kotori_example', name: 'ことり@Tiamat', text: '今日のスクショ！', av: '#E6A8C4', pic: 'linear-gradient(135deg, #35507F, #B9C8E8 55%, #F3E3C8)' },
    { h: 'sora_example', name: 'そら', text: 'FF14 のメンテ、朝までだって', av: '#8FC7B5' },
    { h: 'neko_example', name: 'ねこごはん', text: 'オムライス、卵がうまく巻けた', av: '#E9C46A', pic: 'linear-gradient(135deg, #F6D26B, #F2A65A 60%, #D9583B)' },
  ];
  const TRY_STATE = {
    spoilerWords: [SF.normalize('ヴァルド')], relatedWords: [SF.normalize('FF14')], ignoredWords: new Set(),
    sharedAuthors: new Set(['kotori_example']), manualAuthors: {}, worlds: ['Tiamat'],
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
    c.append(umbrellaIcon(), el('span', null, text));
    return c;
  }

  // ---- 2. 押して試せる見本（例の語はすべて架空） ----
  const demo = $('demo');
  let peekTimer = null;
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function btn(text, fn, cls = 'btn small') {
    const b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }
  function drawHidden() {
    clearTimeout(peekTimer);
    demo.textContent = '';
    const ph = el('div', 'demo-ph');
    const icon = el('div', 'demo-icon');
    icon.appendChild(umbrellaIcon()); // X の上のカバーと同じ傘の印
    const body = el('div', 'demo-body');
    body.append(el('b', null, 'ネタバレの可能性があります'), el('span', null, '理由: ネタバレとして登録された語が入っています'));
    const actions = el('div', 'demo-actions');
    actions.append(btn('表示する', () => drawShown(false), 'btn primary small'), btn('5 秒だけ見る', () => drawShown(true)));
    ph.append(icon, body, actions);
    demo.appendChild(ph);
  }
  function drawShown(peek) {
    demo.textContent = '';
    const post = el('div', 'demo-post');
    const who = el('div', 'who', 'もぐ ');
    who.appendChild(el('span', null, '@example_mog'));
    post.append(who, el('p', null, 'ヴァルドが最後にあんなことになるなんて思わなかった。（見本の架空の投稿です）'));
    const actions = el('div', 'demo-actions');
    actions.appendChild(btn('もう一度隠す', drawHidden));
    post.appendChild(actions);
    // 実際の X では、投稿の右上（名前の行の「…」の左）に傘のマークが出る
    const menu = el('div', 'demo-menu');
    const umb = btn('', drawHidden, 'demo-umb');
    umb.setAttribute('aria-label', '傘のマーク（ネタバレが見えた）');
    umb.appendChild(umbrellaIcon());
    menu.append(umb, el('span', null, '← 実際の X では、投稿にマウスを乗せると右上（「…」の左）に出ます。押して「ネタバレが見えた」を選ぶと隠せます'));
    post.appendChild(menu);
    if (peek) {
      const note = el('p', 'demo-note');
      post.appendChild(note);
      let left = 5;
      const tick = () => {
        note.textContent = `あと ${left} 秒で隠します`;
        if (left-- <= 0) return drawHidden();
        peekTimer = setTimeout(tick, 1000);
      };
      tick();
    }
    demo.appendChild(post);
  }
  function umbrellaIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M11 1.5h2v1.6c4.9.5 8.6 4.3 9 8.9-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0-.6-.5-1.3-.7-2.2-.7V19a3 3 0 0 1-6 0v-.5h2v.5a1 1 0 0 0 2 0v-7.7c-.9 0-1.6.2-2.2.7-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0 .4-4.6 4.1-8.4 9-8.9V1.5z'); // X 上と同じ傘
    svg.appendChild(p);
    return svg;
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
