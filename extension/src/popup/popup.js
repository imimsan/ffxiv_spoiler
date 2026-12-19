// ポップアップ（仕様 2.5 / 2.6 / 2.16 / 2.23）
// 傘のスイッチでオン・オフ、強さは 3 つから選ぶ（1〜5 は「細かく」）、その場で語を登録、登録数はたたむ
(function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  $('title').textContent = SF.CONFIG.APP_NAME;
  document.title = SF.CONFIG.APP_NAME;

  const send = (msg) => chrome.runtime.sendMessage(msg);
  const DEFAULT_ON = SF.DEFAULT_CONFIG.defaultLevel || 3;
  // 3 つの強さ。2 と 4 は「細かく」で選ぶ
  const PRESETS = [
    { v: 1, name: 'ゆるめ', desc: 'ネタバレ確定語だけ' },
    { v: 3, name: 'ふつう', desc: '＋関連語と FF14 勢の画像' },
    { v: 5, name: 'がっちり', desc: '＋FF14 勢の投稿と全員の画像' },
  ];

  let cur = null; // いまの設定
  let reviewDay = null;
  let firstRender = true;

  async function saveSettings(patch) {
    render(await SF.saveSettings(patch));
  }

  // 強さを選び直したら、いまの節目の案内は済んだことにする（設定の書き込みが重ならないよう順に）
  async function chooseLevel(v) {
    if (reviewDay) {
      await send({ type: 'reviewSeen', day: reviewDay });
      reviewDay = null;
      $('review-box').classList.add('hidden');
    }
    await saveSettings({ level: v });
  }

  function levelName(level) {
    const p = PRESETS.find((x) => x.v === level);
    return p ? `${p.name}（レベル ${level}）` : `レベル ${level}`;
  }

  function renderPresets(level) {
    const box = $('presets');
    box.textContent = '';
    const checked = PRESETS.some((p) => p.v === level) ? level : null;
    PRESETS.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'preset';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(p.v === level));
      // 矢印キーで動かす（選ばれた 1 つだけを Tab で止まる場所にする）
      b.tabIndex = p.v === checked || (checked === null && i === 0) ? 0 : -1;
      b.dataset.level = String(p.v);
      const name = document.createElement('b');
      name.textContent = p.name;
      const desc = document.createElement('span');
      desc.textContent = p.desc;
      b.append(name, desc);
      if (p.v === DEFAULT_ON) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'おすすめ';
        b.appendChild(tag);
      }
      b.addEventListener('click', () => chooseLevel(p.v));
      b.addEventListener('keydown', (e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault();
        const next = PRESETS[(i + d + PRESETS.length) % PRESETS.length];
        chooseLevel(next.v).then(() => {
          const el = box.querySelector(`[data-level="${next.v}"]`);
          if (el) el.focus();
        });
      });
      box.appendChild(b);
    });
  }

  function render(s) {
    cur = s;
    const on = s.level > 0 && !s.stop;
    renderPresets(s.level);
    SF.renderLevelSegment($('levels'), s.level, chooseLevel);
    // 2 と 4 は 3 つの中にないので「細かく」を開いて見せる
    if (s.level === 2 || s.level === 4) $('fine').open = true;

    // 傘のスイッチ
    const power = $('power');
    power.setAttribute('aria-pressed', String(on));
    power.disabled = !!s.stop;
    // 名前は見えている文字（オン・オフ）。押した状態は aria-pressed で伝える
    power.title = on ? '押すとオフ' : '押すと守り始めます';
    $('power-label').textContent = s.stop ? '停止中' : on ? 'オン' : 'オフ';
    $('status').textContent = s.stop ? '停止中' : on ? '守っています' : 'オフ';
    $('status-sub').textContent = s.stop
      ? '今は何も隠しません'
      : on
        ? `強さ: ${levelName(s.level)}`
        : '傘を押すと、また守り始めます';

    // 緊急停止中・終了後はその旨を出す（仕様 2.15）
    $('stop').classList.toggle('hidden', !s.stop);
    if (s.stop) $('stop').textContent = SF.STOP_TEXT[s.stop.reason] + (s.stop.message ? ` ${s.stop.message}` : '');
    // オフのときは強さを出さない（傘を押すと前の強さに戻る）
    $('strength').classList.toggle('hidden', !on);
    $('tabcount-box').classList.toggle('hidden', !on);
    $('cleared-box').classList.toggle('hidden', !on);
    // クリア後の案内は一度だけ（閉じるか登録ページを開いたら出さない）
    $('thanks-box').classList.toggle('hidden', on || !!s.clearGuideSeen || !s.clearedAt);
    // オフ（クリア後）なら、登録の欄を最初から開いておく
    if (firstRender) {
      $('add-box').open = !on && !s.stop;
      firstRender = false;
    }
  }

  function ago(t) {
    if (!t) return 'まだ取得していません';
    const min = Math.floor((Date.now() - t) / 60000);
    if (min < 1) return '最終更新 たった今';
    if (min < 60) return `最終更新 ${min} 分前`;
    const h = Math.floor(min / 60);
    return h < 24 ? `最終更新 ${h} 時間前` : `最終更新 ${new Date(t).toLocaleDateString('ja-JP')}`;
  }

  function renderStatus(st) {
    // 配布リストを取得していない間は同梱の初期リストを使う
    const counts = (st.shared && st.shared.counts) || st.initial;
    const fmt = (n) => Number(n || 0).toLocaleString('ja-JP');
    $('c-spoiler').textContent = fmt(counts.spoiler);
    $('c-related').textContent = fmt(counts.related);
    $('c-authors').textContent = fmt(counts.authors);
    $('c-mine').textContent = fmt(st.mine.spoiler + st.mine.related + st.mine.ff14);
    $('stats-sum').textContent = `確定語 ${fmt(counts.spoiler)}・${ago(st.shared && st.shared.fetchedAt).replace('最終更新 ', '')}`;
    $('sync-info').textContent = ago(st.shared && st.shared.fetchedAt) + (st.pending ? `・未送信 ${st.pending} 件` : '');
    // 発売からの日数と、節目の見直しの案内（仕様 2.21。自動ではゆるめない）
    const d = st.days || {};
    const on = st.level > 0 && !st.stop;
    if (d.day !== null && d.day !== undefined && !st.stop) {
      $('days').textContent = d.day >= 1 ? `発売から ${d.day} 日目・終了まであと ${d.left} 日` : `発売まであと ${1 - d.day} 日`;
      $('days').classList.remove('hidden');
    }
    reviewDay = on ? st.review : null;
    $('review-box').classList.toggle('hidden', !reviewDay);
    if (reviewDay) {
      $('review-text').textContent = `発売から ${reviewDay} 日たちました。進み具合に合わせて、強さを見直しますか？（自動ではゆるめません）`;
    }
    // クリアしたあと、隠していた投稿を読める
    $('later-box').classList.toggle('hidden', on || !st.readLater);
    if (!on && st.readLater) $('later-text').textContent = `隠していた投稿が ${st.readLater} 件あります。クリアした今なら、まとめて読めます。`;
  }

  async function renderTabCount() {
    // 開いているタブの X に聞く（ツールバーのアイコンには件数を出さない）。X 以外のタブなら、そう伝える
    let r = null;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      r = tab ? await chrome.tabs.sendMessage(tab.id, { type: 'tabCount' }) : null;
    } catch (e) {
      r = null;
    }
    const box = $('tabcount-box');
    if (r && typeof r.count === 'number') {
      box.textContent = 'このタブで ';
      const b = document.createElement('b');
      b.id = 'tabcount';
      b.textContent = String(r.count);
      box.append(b, ' 件隠しました');
    } else {
      box.textContent = 'X を開くと、隠した数がここに出ます';
    }
  }

  async function refresh() {
    render(await SF.getSettings());
    renderTabCount();
    const st = await send({ type: 'getStatus' });
    if (st) renderStatus(st);
  }

  // ---------- お知らせ（ポップアップの中に出す。X の画面と同じ言い方） ----------
  let toastTimer = null;
  function toast(text, { ms = 4000, actions = [] } = {}) {
    clearTimeout(toastTimer);
    $('toast-text').textContent = text;
    const row = $('toast-actions');
    row.textContent = '';
    for (const [label, fn] of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small';
      b.textContent = label;
      b.addEventListener('click', async () => {
        b.disabled = true;
        await fn();
      });
      row.appendChild(b);
    }
    $('toast').classList.remove('hidden');
    toastTimer = setTimeout(() => $('toast').classList.add('hidden'), ms);
  }
  const KIND_LABEL = { spoiler: '確定語', related: '関連語' };
  function toastHeld(word, kind, ms) {
    const other = kind === 'spoiler' ? 'related' : 'spoiler';
    toast(`「${word}」を${KIND_LABEL[kind]}に登録しました`, {
      ms: ms || 8000,
      actions: [
        [`${KIND_LABEL[other]}にする`, async () => {
          await send({ type: 'changeHeld', value: word, kind: other });
          toastHeld(word, other, ms);
          refresh();
        }],
        ['取り消す', async () => {
          await send({ type: 'changeHeld', value: word, kind: null });
          toast(`「${word}」の登録を取り消しました`);
          refresh();
        }],
      ],
    });
  }

  // その場で登録する（二重に送らない）
  let adding = false;
  $('add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (adding) return;
    const input = $('add-word');
    const value = input.value.trim();
    if (!value) return input.focus();
    adding = true;
    $('add-go').disabled = true;
    try {
      const r = await send({ type: 'addWordHeld', value, kind: 'spoiler' });
      if (!r || !r.ok) {
        const msg = r && { too_short: '3 文字以上で入れてください', too_long: '長すぎます' }[r.error];
        toast(msg || '登録できませんでした');
        return;
      }
      input.value = '';
      if (r.error === 'rate_limited') toast('今日の送信上限に達したため、この端末だけに登録しました');
      else if (r.held) toastHeld(r.word, r.kind, r.holdMs);
      else toast('登録しました');
      refresh();
    } finally {
      adding = false;
      $('add-go').disabled = false;
    }
  });

  $('power').addEventListener('click', () => {
    if (!cur || cur.stop) return;
    if (cur.level > 0) saveSettings({ level: 0, lastLevel: cur.level });
    else chooseLevel(cur.lastLevel > 0 ? cur.lastLevel : DEFAULT_ON);
  });
  $('cleared').addEventListener('click', () => saveSettings({ level: 0, lastLevel: cur ? cur.level : DEFAULT_ON, clearedAt: Date.now() }));
  $('close-thanks').addEventListener('click', () => saveSettings({ clearGuideSeen: true }));
  $('sync').addEventListener('click', async () => {
    $('sync').disabled = true;
    const st = await send({ type: 'syncNow' });
    $('sync').disabled = false;
    if (st) renderStatus(st);
  });
  // 登録ページを開く。#ext= で自分の ID を渡すので、ストアの ID が決まる前や手元で読み込んだ版でもサイトとつながる（仕様 2.22）
  const openSite = () =>
    chrome.tabs.create({ url: new URL(`register.html#ext=${chrome.runtime.id}`, SF.CONFIG.SITE_URL).toString() });
  $('open-site').addEventListener('click', async () => {
    await SF.saveSettings({ clearGuideSeen: true });
    openSite();
  });
  $('open-site2').addEventListener('click', openSite);
  $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('open-guide').addEventListener('click', () => chrome.tabs.create({ url: new URL('guide.html', SF.CONFIG.SITE_URL).toString() }));
  $('review-ok').addEventListener('click', async () => {
    await send({ type: 'reviewSeen', day: reviewDay });
    $('review-box').classList.add('hidden');
  });
  $('open-later').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#sec-later') }));

  SF.renderPalettePicker($('palette'), { mini: true });
  // 速さの試験で使う印（開いてから、状態まで出そろった時刻）
  refresh().then(() => performance.mark('sf-ready'));
})();
