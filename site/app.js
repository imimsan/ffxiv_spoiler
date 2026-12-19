// 外部登録サイト（仕様 2.4 の 2）。語は拡張機能に渡し、拡張機能が匿名 ID をつけてサーバーに送る。
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const brand = window.SF_BRAND || {};
  document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = brand.name));
  document.title = `ネタバレ語の登録 | ${brand.name}`;
  const $ = (id) => document.getElementById(id);
  const ERRORS = {
    too_short: '3 文字以上にしてください',
    too_long: '長すぎます',
    rate_limited: '今日の送信上限のため、この端末だけに登録しました',
    offline: 'サーバーにはあとで送ります',
  };

  function call(msg) {
    return new Promise((resolve) => {
      if (!window.chrome || !chrome.runtime || !chrome.runtime.sendMessage) return resolve(null);
      try {
        chrome.runtime.sendMessage(cfg.EXTENSION_ID, msg, (res) => {
          if (chrome.runtime.lastError) return resolve(null);
          resolve(res || null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function show(id, on) {
    $(id).classList.toggle('hidden', !on);
  }

  async function init() {
    $('store-link').href = cfg.STORE_URL;
    const pong = await call({ type: 'ping' });
    if (!pong || !pong.ok) {
      show('need-extension', true);
      return;
    }
    show('confirm', true);
  }

  $('cleared').addEventListener('change', (e) => {
    $('go').disabled = !e.target.checked;
  });
  $('go').addEventListener('click', () => {
    show('confirm', false);
    show('form', true);
    loadMine();
  });

  $('submit').addEventListener('click', async () => {
    const words = $('words')
      .value.split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!words.length) return;
    const kind = document.querySelector('input[name="kind"]:checked').value;
    $('submit').disabled = true;
    const res = await call({ type: 'addWords', words, kind });
    $('submit').disabled = false;
    const ul = $('results');
    ul.textContent = '';
    if (!res || !res.ok) {
      const li = document.createElement('li');
      li.className = 'ng';
      li.textContent = '拡張機能に渡せませんでした。ページを再読み込みしてください。';
      ul.appendChild(li);
      return;
    }
    const failed = [];
    res.results.forEach((r, i) => {
      const li = document.createElement('li');
      const w = document.createElement('span');
      w.textContent = words[i];
      const s = document.createElement('span');
      if (r.ok) {
        s.className = 'ok';
        s.textContent =
          typeof r.reporters === 'number'
            ? `登録しました（報告 ${r.reporters} 件${r.published ? '・全員に配布中' : ''}）`
            : '登録しました' + (r.error ? `（${ERRORS[r.error] || r.error}）` : '');
      } else {
        s.className = 'ng';
        s.textContent = ERRORS[r.error] || '登録できませんでした';
        failed.push(words[i]);
      }
      li.append(w, s);
      ul.appendChild(li);
    });
    $('words').value = failed.join('\n');
    loadMine();
  });

  async function loadMine() {
    const res = await call({ type: 'listMyWords' });
    const ul = $('mine');
    ul.textContent = '';
    const list = (res && res.words) || [];
    if (!list.length) {
      const li = document.createElement('li');
      li.className = 'small';
      li.textContent = 'まだありません';
      ul.appendChild(li);
      return;
    }
    for (const w of list.sort((a, b) => b.t - a.t)) {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${w.label || w.value}（${w.kind === 'related' ? '関連語' : '確定語'}）`;
      const btn = document.createElement('button');
      btn.className = 'secondary';
      btn.type = 'button';
      btn.textContent = '取り消す';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        await call({ type: 'removeMyWord', value: w.value, kind: w.kind });
        loadMine();
      });
      li.append(label, btn);
      ul.appendChild(li);
    }
  }

  init();
})();
