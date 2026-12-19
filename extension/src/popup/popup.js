// ポップアップ: レベル切替・登録数（件数のみ）・計測の表示（仕様 2.5 / 2.6 / 2.12）
(function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  $('title').textContent = SF.CONFIG.APP_NAME;
  document.title = SF.CONFIG.APP_NAME;

  const send = (msg) => chrome.runtime.sendMessage(msg);

  const getSettings = SF.getSettings;
  async function saveSettings(patch) {
    render(await SF.saveSettings(patch));
  }

  function renderLevels(level) {
    SF.renderLevelPicker($('levels'), level, (v) => saveSettings({ level: v }));
  }

  function render(s) {
    renderLevels(s.level);
    // 緊急停止中・終了後はその旨を出す（仕様 2.15）
    $('stop').classList.toggle('hidden', !s.stop);
    if (s.stop) $('stop').textContent = SF.STOP_TEXT[s.stop.reason] + (s.stop.message ? ` ${s.stop.message}` : '');
    const on = s.level > 0 && !s.stop;
    $('status').textContent = on ? 'オン' : 'オフ';
    $('status').classList.toggle('off', !on);
    $('cleared-box').classList.toggle('hidden', !on);
    $('thanks-box').classList.toggle('hidden', on);
    $('send-metrics').checked = !!s.sendMetrics;
  }

  function row(table, label, value) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.textContent = label;
    const td = document.createElement('td');
    td.textContent = value;
    tr.append(th, td);
    table.appendChild(tr);
  }

  function renderStatus(st) {
    // 配布リストを取得していない間は同梱の初期リストを使う
    const counts = (st.shared && st.shared.counts) || st.initial;
    $('c-spoiler').textContent = counts.spoiler;
    $('c-related').textContent = counts.related;
    $('c-authors').textContent = counts.authors;
    $('c-mine').textContent = st.mine.spoiler + st.mine.related + st.mine.ff14;
    const when = st.shared && st.shared.fetchedAt ? new Date(st.shared.fetchedAt).toLocaleString('ja-JP') : 'まだ取得していません';
    $('sync-info').textContent =
      `配布リスト: ${when}` + (st.pending ? `・未送信 ${st.pending} 件` : '') + `・今日の送信 ${st.dailyUsed}/${SF.CONFIG.DAILY_LIMIT}`;

    // 段階ごとに「そこで決まった数」と「次へ回った数」
    const m = st.metrics;
    const t = $('metrics');
    t.textContent = '';
    const stages = m.stages || {};
    let remain = m.judged || 0;
    row(t, '判定した投稿', `${remain} 件`);
    for (const [key, label] of [
      ['cache', '1. キャッシュ'],
      ['keyword', '2. キーワード'],
      ['author', '3. 投稿者'],
    ]) {
      const decided = stages[key] || 0;
      remain -= decided;
      row(t, label, `決定 ${decided} / 次へ ${Math.max(remain, 0)}`);
    }
    const a = m.actions || {};
    row(t, '隠した / ぼかした / 表示', `${a.hide || 0} / ${a.blurMedia || 0} / ${a.show || 0}`);
    const avg = m.judged ? (m.totalMs / m.judged).toFixed(2) : '0';
    row(t, '処理時間（平均 / 最大）', `${avg} ms / ${(m.maxMs || 0).toFixed(2)} ms`);
    const r = m.reports || {};
    row(t, '報告: 見えた / 隠しすぎ / 間違った語', `${r.leak || 0} / ${r.overhide || 0} / ${r.wrongWord || 0}`);
  }

  async function refresh() {
    render(await getSettings());
    const st = await send({ type: 'getStatus' });
    if (st) renderStatus(st);
  }

  $('cleared').addEventListener('click', () => saveSettings({ level: 0 }));
  $('send-metrics').addEventListener('change', (e) => saveSettings({ sendMetrics: e.target.checked }));
  $('sync').addEventListener('click', async () => {
    $('sync').disabled = true;
    const st = await send({ type: 'syncNow' });
    $('sync').disabled = false;
    if (st) renderStatus(st);
  });
  const openSite = () => chrome.tabs.create({ url: SF.CONFIG.SITE_URL });
  $('open-site').addEventListener('click', openSite);
  $('open-site2').addEventListener('click', openSite);
  $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('reset-metrics').addEventListener('click', async () => {
    await send({ type: 'resetMetrics' });
    refresh();
  });

  refresh();
})();
