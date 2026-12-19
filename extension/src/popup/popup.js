// ポップアップ: 状態・このタブで隠した数・レベル切替・登録数（件数のみ）（仕様 2.5 / 2.6 / 2.16）
(function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  $('title').textContent = SF.CONFIG.APP_NAME;
  document.title = SF.CONFIG.APP_NAME;

  const send = (msg) => chrome.runtime.sendMessage(msg);

  async function saveSettings(patch) {
    render(await SF.saveSettings(patch));
  }

  function render(s) {
    SF.renderLevelSegment($('levels'), s.level, async (v) => {
      // 強さを選び直したら、いまの節目の案内は済んだことにする（設定の書き込みが重ならないよう順に）
      if (reviewDay) {
        await send({ type: 'reviewSeen', day: reviewDay });
        reviewDay = null;
        $('review-box').classList.add('hidden');
      }
      saveSettings({ level: v });
    });
    // 緊急停止中・終了後はその旨を出す（仕様 2.15）
    $('stop').classList.toggle('hidden', !s.stop);
    if (s.stop) $('stop').textContent = SF.STOP_TEXT[s.stop.reason] + (s.stop.message ? ` ${s.stop.message}` : '');
    const on = s.level > 0 && !s.stop;
    $('status').textContent = s.stop ? '停止中' : on ? '守っています' : 'オフ';
    $('status').classList.toggle('off', !on);
    $('tabcount-box').classList.toggle('hidden', !on);
    $('cleared-box').classList.toggle('hidden', !on);
    // クリア後の案内は一度だけ（閉じるか登録ページを開いたら出さない）
    $('thanks-box').classList.toggle('hidden', on || !!s.clearGuideSeen || !s.clearedAt);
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
      $('review-text').textContent = `発売から ${reviewDay} 日たちました。進み具合に合わせて、下の強さを見直しますか？（自動ではゆるめません）`;
    }
    // クリアしたあと、隠していた投稿を読める
    $('later-box').classList.toggle('hidden', on || !st.readLater);
    if (!on && st.readLater) $('later-text').textContent = `隠していた投稿が ${st.readLater} 件あります。クリアした今なら、まとめて読めます。`;
  }
  let reviewDay = null;

  async function renderTabCount() {
    try {
      // 開いているタブの X に聞く（ツールバーのアイコンには件数を出さない）
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const r = tab ? await chrome.tabs.sendMessage(tab.id, { type: 'tabCount' }) : null;
      $('tabcount').textContent = String((r && r.count) || 0);
    } catch (e) {
      $('tabcount').textContent = '0';
    }
  }

  async function refresh() {
    render(await SF.getSettings());
    renderTabCount();
    const st = await send({ type: 'getStatus' });
    if (st) renderStatus(st);
  }

  $('cleared').addEventListener('click', () => saveSettings({ level: 0, clearedAt: Date.now() }));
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
