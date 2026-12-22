// 語の登録ページ（仕様 2.22）。語は拡張機能に渡し、拡張機能が匿名 ID をつけてサーバーに送る。
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const brand = window.SF_BRAND || {};
  const EXT = window.SF_EXT;
  const $ = (id) => document.getElementById(id);
  document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = brand.name));
  document.querySelectorAll('[data-brand-en]').forEach((e) => (e.textContent = brand.nameEn || ''));
  document.title = `ネタバレ語を登録する | ${brand.name}`;

  const MIN = 3;
  const MAX = 60;
  const LIMIT = 100;
  const CLEARED_KEY = 'sf-cleared';
  const ERRORS = {
    too_short: '3 文字以上にしてください',
    too_long: '60 文字までにしてください',
    rate_limited: '今日の分がいっぱいなので、みんなへは明日、自動で送ります',
    offline: 'みんなへはあとで送ります',
    ended: '語の配布は終わったので、このパソコンだけで使います',
  };

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function umbrellaIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'ic');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', '#umbrella');
    svg.appendChild(use);
    return svg;
  }
  // 比べるためのそろえ方（拡張機能の正規化の簡易版。最終的な判定は拡張機能が行う）
  const key = (s) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
      .replace(/\s+/g, '');

  // ---- 画面の切り替え ----
  const STATES = ['ended', 'checking', 'unsupported', 'missing', 'blocked', 'confirm', 'form'];
  function view(name) {
    for (const s of STATES) $(`st-${s}`).classList.toggle('hidden', s !== name);
    const step = name === 'form' ? 3 : name === 'confirm' ? 2 : 1;
    document.querySelectorAll('#steps li').forEach((li) => {
      const n = Number(li.dataset.step);
      li.classList.toggle('done', n < step);
      li.classList.toggle('now', n === step);
      if (n === step) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
  }

  document.querySelectorAll('[data-reload]').forEach((b) => b.addEventListener('click', () => location.reload()));

  // ---- クリアの確認 ----
  function remembered() {
    try {
      return localStorage.getItem(CLEARED_KEY) === '1';
    } catch (e) {
      return false;
    }
  }
  const fitGo = () => ($('go').disabled = !$('cleared').checked);
  $('cleared').addEventListener('change', fitGo);
  // 「戻る」で開き直すと、ブラウザがチェックと書きかけの語を元に戻す。知らせは来ず、下の begin() よりあとになることもあるので、開き終わったところでもう一度そろえる
  addEventListener('pageshow', () => {
    fitGo();
    if (!$('st-form').classList.contains('hidden')) preview();
  });
  $('go').addEventListener('click', () => {
    if ($('remember').checked) {
      try {
        localStorage.setItem(CLEARED_KEY, '1');
      } catch (e) {}
    }
    openForm();
  });
  function openForm() {
    view('form');
    loadMine();
    $('words').focus();
  }

  // ---- 1 行ずつの下見 ----
  let mine = [];
  let valid = [];
  let sending = false; // 登録を送っている間は、もう一度送らせない
  const out = new Set(); // この画面で登録して、もう配られている語（拡張機能の手元のリストは、次に取りに行くまで古いまま）
  function lines() {
    return $('words')
      .value.split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  function preview() {
    const ul = $('preview');
    ul.textContent = '';
    const kind = 'spoiler';
    const have = new Set(mine.filter((w) => w.kind === kind).map((w) => key(w.label || w.value)));
    const seen = new Set();
    valid = [];
    for (const w of lines()) {
      const k = key(w);
      const len = [...k].length; // 拡張機能と同じく、そろえたあとの長さで数える
      let ng = '';
      if (len < MIN) ng = '3 文字以上に';
      else if (len > MAX) ng = '60 文字までに';
      else if (seen.has(k)) ng = '同じ語が上にあります';
      else if (have.has(k)) ng = '登録済み';
      else if (valid.length >= LIMIT) ng = '一度に 100 語まで';
      seen.add(k);
      if (!ng) valid.push(w);
      const li = el('li', ng ? 'ng' : 'ok');
      li.append(el('span', 'pv-word', w), el('span', 'pv-note', ng || 'OK'));
      ul.appendChild(li);
    }
    if (sending) return;
    $('submit').disabled = !valid.length;
    $('submit').textContent = valid.length ? `${valid.length} 語を登録する` : '登録する';
  }
  $('words').addEventListener('input', preview);
  $('words').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!$('submit').disabled) $('submit').click();
    }
  });

  // ---- 登録 ----
  /** 登録した結果の 1 行。ふだんの投稿にもよく出る言葉には、「みんなにも登録する」を付ける */
  function resultRow(word, r, kind) {
    let text = `「${word}」: ${ERRORS[r.error] || '登録できませんでした'}`;
    if (r.ok) {
      if (!r.already) out[r.published ? 'add' : 'delete'](key(word));
      // asked: 「みんなにも登録する」を選んだ、ありふれた言葉。人数がそろっても、開発者が確かめるまで配らない
      const more = r.asked && !r.published && !r.error ? '。開発者が確かめてから、みんなに配ります'
        : typeof r.reporters === 'number' ? `（報告 ${r.reporters} 件${r.published ? '・みんなに配布中' : ''}）`
        : r.common ? '。ふだんの投稿にもよく出る言葉なので、このパソコンだけで使います'
          // 以前の版（0.2.x）は、上限を超えた分を翌日に送り直さない
          : r.error === 'rate_limited' && !r.later ? '（今日の分がいっぱいなので、このパソコンだけに登録しました）'
            : r.error ? `（${ERRORS[r.error] || ERRORS.offline}）` : '';
      text = r.already ? `「${word}」は、もう登録してあります` : `「${word}」を登録しました${more}`;
    }
    const li = el('li', r.ok ? '' : 'ng');
    li.dataset.word = key(word);
    if (r.ok) li.appendChild(umbrellaIcon());
    li.appendChild(el('span', null, text));
    if (r.ok && r.common) {
      const b = el('button', 'btn mini', 'みんなにも登録する');
      b.type = 'button';
      b.addEventListener('click', async () => {
        b.disabled = true;
        const res = await EXT.call({ type: 'addWords', words: [word], kind, share: true });
        const next = res && res.ok && res.results[0];
        li.replaceWith(resultRow(word, next || { ok: false }, kind));
        loadMine();
        if (document.activeElement === document.body) $('words').focus({ preventScroll: true }); // 押したボタンは消えた
      });
      li.appendChild(b);
    }
    return li;
  }
  $('submit').addEventListener('click', async () => {
    const words = valid.slice();
    if (!words.length || sending) return;
    sending = true;
    const kind = 'spoiler';
    $('submit').disabled = true;
    // 10 語ずつ渡して、どこまで進んだかを出す
    const CHUNK = 10;
    const results = [];
    let res = null;
    for (let i = 0; i < words.length; i += CHUNK) {
      $('submit').textContent = words.length > CHUNK ? `送っています… ${i} / ${words.length}` : '送っています…';
      res = await EXT.call({ type: 'addWords', words: words.slice(i, i + CHUNK), kind });
      if (!res || !res.ok) break;
      results.push(...res.results);
    }
    const ul = $('results');
    ul.textContent = '';
    if (!results.length) {
      ul.appendChild(el('li', 'ng', '拡張機能に渡せませんでした。このページを読み込み直してください。'));
      sending = false;
      preview();
      return;
    }
    const failed = [];
    // 途中で渡せなくなったら、残りの語は入力欄に残して、赤い行で知らせる（黙って消さない）
    const lost = words.slice(results.length);
    if (lost.length) ul.appendChild(el('li', 'ng', `残りの ${lost.length} 語は、まだ登録できていません。入力欄に残してあるので、もう一度「登録する」を押してください。`));
    // 1 日の上限を超えた分は、まとめて 1 行で知らせる
    const later = results.filter((r) => r.ok && r.later).length;
    if (later) {
      const li = el('li', 'later');
      li.append(umbrellaIcon(), el('span', null, `今日の分（1 日 50 語）を超えた ${later} 語は、明日から 1 日 50 語ずつ、自動で送ります。このパソコンでは、もう効いています。`));
      ul.appendChild(li);
    }
    results.forEach((r, i) => {
      if (r.ok && r.later) return;
      if (!r.ok) failed.push(words[i]);
      ul.appendChild(resultRow(words[i], r, kind));
    });
    // 登録できた語は入力欄から消す。できなかった語と、下見ではじいた行は残す
    const sent = new Set(words.slice(0, results.length).filter((w) => !failed.includes(w)));
    $('words').value = lines()
      .filter((w) => !sent.has(w))
      .join('\n');
    sending = false;
    await loadMine();
  });

  // ---- 自分が登録した語 ----
  async function loadMine() {
    const res = await EXT.call({ type: 'listMyWords' });
    if (!res) return preview(); // 拡張機能に届かないときは、前の一覧を残す（「まだありません」と出すと、消えたように見える）
    mine = res.words || [];
    const ul = $('mine');
    ul.textContent = '';
    $('mine-count').textContent = String(mine.length);
    if (!mine.length) ul.appendChild(el('li', 'empty', 'まだありません'));
    for (const w of mine.slice().sort((a, b) => b.t - a.t)) {
      const li = el('li');
      const btn = el('button', 'btn mini', '取り消す');
      btn.type = 'button';
      btn.setAttribute('aria-label', `「${w.label || w.value}」を取り消す`);
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const done = await EXT.call({ type: 'removeMyWord', value: w.value, kind: w.kind });
        if (!done || !done.ok) {
          btn.disabled = false;
          $('results').replaceChildren(el('li', 'ng', '取り消せませんでした。このページを読み込み直してください。'));
          return;
        }
        const k = key(w.label || w.value);
        out.delete(k);
        for (const x of [...$('results').children]) if (x.dataset.word === k) x.remove(); // 「登録しました」を残さない
        const at = [...ul.children].indexOf(li);
        await loadMine();
        // キーボードで続けて取り消せるように、次の語へ（なければ入力欄へ）
        const next = [...ul.querySelectorAll('button')];
        (next[Math.min(at, next.length - 1)] || $('words')).focus();
      });
      const shared = w.published || out.has(key(w.label || w.value));
      const state = el('span', 'state' + (shared ? '' : ' wait'), w.local ? 'このパソコンだけ' : shared ? 'みんなに配布中' : w.later ? '明日から送ります' : '確認待ち');
      const tag = el('span', 'tag' + (w.kind === 'related' ? ' related' : ''), w.kind === 'related' ? 'FF14の話題の語' : 'ネタバレ語');
      li.append(el('b', null, w.label || w.value), tag, state, btn);
      ul.appendChild(li);
    }
    preview();
  }
  // ほかの画面（設定・ポップアップ・X）で登録した・取り消した語を、このページに戻ってきたときに反映する
  const refresh = () => {
    if (!document.hidden && !sending && !$('st-form').classList.contains('hidden')) loadMine();
  };
  document.addEventListener('visibilitychange', refresh);
  $('words').addEventListener('focus', refresh); // ポップアップや、横に並べた窓から戻ったときは、ページが隠れていないので、上の知らせが来ない

  // ---- 何人で配られるか（サーバーの設定） ----
  fetch(`${cfg.API_BASE}/v1/entries`)
    .then((r) => r.json())
    .then((d) => {
      const n = (d.addThresholds && d.addThresholds.spoiler) || d.addThreshold;
      if (n) document.querySelectorAll('[data-threshold]').forEach((x) => (x.textContent = String(n)));
    })
    .catch(() => {});

  // ---- はじめに、拡張機能とつながるか調べる ----
  const ended = () => !!window.SF_STATE && SF_STATE.phase === 'ended';
  function begin() {
    if (ended()) return view('ended');
    view('checking');
    EXT.detect().then((r) => {
      if (ended()) return view('ended');
      if (r.state !== 'connected') return view(r.state);
      if (remembered()) return openForm();
      fitGo();
      view('confirm');
    });
  }
  begin();
  // 遠隔設定の日付で、終わった・まだ終わっていないが変わったとき
  addEventListener('sf-phase', () => {
    if (ended() || !$('st-ended').classList.contains('hidden')) begin();
  });
})();
