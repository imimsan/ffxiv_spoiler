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

  // ---- 1. レベル ----
  function drawLevel(level) {
    document.querySelectorAll('.choice').forEach((c) => {
      const on = Number(c.dataset.level) === level;
      c.classList.toggle('on', on);
      c.setAttribute('aria-checked', String(on));
    });
    SF.renderLevelSegment($('levels'), level, choose);
    // 2・4・オフのときは細かい選び方を開いておく
    if (![1, 3, 5].includes(level)) $('fine').open = true;
  }
  async function choose(v) {
    drawLevel((await SF.saveSettings({ level: v })).level);
  }
  // 説明は shared/config.js の LEVELS 1 か所から（仕様 2.23）
  document.querySelectorAll('.choice').forEach((c) => {
    const lv = SF.LEVELS.find((l) => l.value === Number(c.dataset.level));
    if (lv) c.querySelector('span').textContent = lv.long;
  });
  document.querySelectorAll('.choice').forEach((c) => c.addEventListener('click', () => choose(Number(c.dataset.level))));
  drawLevel((await SF.getSettings()).level);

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
    icon.appendChild(svgIcon());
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
  function svgIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M12 6c3.8 0 7.1 2.2 8.9 5.5a1 1 0 0 1 0 1C20.3 13.6 19.5 14.6 18.6 15.4l-1.4-1.4c.7-.6 1.3-1.3 1.7-2-1.5-2.4-4-4-6.9-4-.7 0-1.4.1-2 .3L8.4 6.7C9.5 6.2 10.7 6 12 6zM3.7 2.3l18 18-1.4 1.4-3.3-3.3c-1.5.7-3.2 1.1-5 1.1-3.8 0-7.1-2.2-8.9-5.5a1 1 0 0 1 0-1c.8-1.4 1.9-2.7 3.2-3.7L2.3 3.7l1.4-1.4zm3.9 6.7c-.9.7-1.7 1.6-2.3 2.5 1.5 2.4 4 4 6.9 4 1.2 0 2.3-.3 3.4-.7l-1.7-1.7c-.5.2-1.1.4-1.7.4a3 3 0 0 1-3-3c0-.6.2-1.2.4-1.7L7.6 9z');
    svg.appendChild(p);
    return svg;
  }
  drawHidden();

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
  $('next').addEventListener('click', () => go(step + 1));
  $('back').addEventListener('click', () => go(step - 1));
  $('later').addEventListener('click', () => go(3));
  go(1);
})();
