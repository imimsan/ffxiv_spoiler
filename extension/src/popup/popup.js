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
    SF.renderLevelSegment($('levels'), s.level, (v) => saveSettings({ level: v }));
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
  }

  async function renderTabCount() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const text = tab ? await chrome.action.getBadgeText({ tabId: tab.id }) : '';
      $('tabcount').textContent = text || '0';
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
  const openSite = () => chrome.tabs.create({ url: SF.CONFIG.SITE_URL });
  $('open-site').addEventListener('click', async () => {
    await SF.saveSettings({ clearGuideSeen: true });
    openSite();
  });
  $('open-site2').addEventListener('click', openSite);
  $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());

  refresh();
})();
