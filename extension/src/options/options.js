// 設定ページ: レベル、FF14 勢の手動登録、自分の語、端末のデータ
(async function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  const send = (msg) => chrome.runtime.sendMessage(msg);
  document.title = `設定 | ${SF.CONFIG.APP_NAME}`;
  $('title').textContent = `設定 | ${SF.CONFIG.APP_NAME}`;
  $('privacy').href = new URL('privacy.html', SF.CONFIG.SITE_URL).toString();

  function li(...children) {
    const e = document.createElement('li');
    e.append(...children);
    return e;
  }
  function span(text, cls) {
    const e = document.createElement('span');
    if (cls) e.className = cls;
    e.textContent = text;
    return e;
  }
  function btn(text, onClick, cls = 'btn mini') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }
  function msg(id, text, ok) {
    $(id).textContent = text;
    $(id).className = 'msg ' + (ok ? 'ok' : 'ng');
  }

  // ---- レベル ----
  async function drawLevels(level) {
    SF.renderLevelPicker($('levels'), level, async (v) => drawLevels((await SF.saveSettings({ level: v })).level));
  }
  drawLevels((await SF.getSettings()).level);

  // ---- FF14 勢 ----
  async function drawAuthors() {
    const { authors } = await send({ type: 'listManualAuthors' });
    const ul = $('authors');
    ul.textContent = '';
    const entries = Object.entries(authors).sort((a, b) => a[0].localeCompare(b[0]));
    if (!entries.length) {
      const e = li(span('まだありません'));
      e.classList.add('empty');
      ul.appendChild(e);
    }
    for (const [handle, yes] of entries) {
      const a = document.createElement('a');
      a.href = `https://x.com/${handle}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = '@' + handle;
      const grow = document.createElement('span');
      grow.className = 'grow';
      grow.appendChild(a);
      ul.appendChild(
        li(
          grow,
          span(yes ? 'FF14 勢' : 'FF14 勢ではない', 'badge' + (yes ? '' : ' no')),
          btn('取り消す', async () => {
            await send({ type: 'setAuthor', handle, isFF14: null });
            drawAuthors();
          })
        )
      );
    }
  }
  $('author-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const handle = $('author-handle').value.trim().replace(/^@/, '');
    const r = await send({ type: 'setAuthor', handle, isFF14: $('author-kind').value === '1' });
    if (!r || !r.ok) return msg('author-msg', 'アカウント ID は英数字と _ の 15 文字以内で入力してください', false);
    $('author-handle').value = '';
    msg('author-msg', `@${handle.toLowerCase()} を登録しました`, true);
    drawAuthors();
  });
  drawAuthors();

  // ---- 自分の語（ネタバレになるので、押すまで見せない） ----
  async function drawWords() {
    const { words } = await send({ type: 'listMyWords' });
    $('word-count').textContent = `いま ${words.length} 件。`;
    const ul = $('words');
    ul.textContent = '';
    if (!words.length) {
      const e = li(span('まだありません'));
      e.classList.add('empty');
      ul.appendChild(e);
    }
    for (const w of words.sort((a, b) => b.t - a.t)) {
      const grow = span(w.label || w.value, 'grow');
      ul.appendChild(
        li(
          grow,
          span(w.kind === 'related' ? '関連語' : '確定語', 'badge' + (w.kind === 'related' ? ' no' : '')),
          btn('取り消す', async () => {
            await send({ type: 'removeMyWord', value: w.value, kind: w.kind });
            drawWords();
          })
        )
      );
    }
  }
  $('show-words').addEventListener('click', () => {
    $('word-gate').classList.add('hidden');
    $('word-area').classList.remove('hidden');
  });
  $('word-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = $('word-input').value.trim();
    if (!value) return;
    const r = await send({ type: 'addWord', value, kind: $('word-kind').value });
    if (!r || !r.ok) {
      const text = { too_short: '3 文字以上にしてください', too_long: '長すぎます' }[r && r.error] || '登録できませんでした';
      return msg('word-msg', text, false);
    }
    $('word-input').value = '';
    const count = typeof r.reporters === 'number' ? `（みんなからの報告: ${r.reporters} 件）` : '';
    msg('word-msg', `登録しました${count}`, true);
    drawWords();
  });
  drawWords();

  // ---- 端末のデータ ----
  async function drawData() {
    const st = await send({ type: 'getStatus' });
    $('n-hidden').textContent = st.manualHidden;
    $('n-ignored').textContent = st.ignored;
  }
  $('clear-hidden').addEventListener('click', async () => {
    await send({ type: 'clearManualHidden' });
    drawData();
  });
  $('clear-ignored').addEventListener('click', async () => {
    await send({ type: 'clearIgnored' });
    drawData();
  });
  $('reset-all').addEventListener('click', async () => {
    if (!confirm('この端末に保存した登録・計測・隠した投稿をすべて消します。よろしいですか？')) return;
    await send({ type: 'resetAll' });
    drawAuthors();
    drawWords();
    drawData();
  });
  drawData();
})();
