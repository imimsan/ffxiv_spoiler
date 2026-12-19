// ポップアップ: レベル切替・登録数（件数のみ）・計測の表示（仕様 2.5 / 2.6 / 2.12）
(function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  document.getElementById('title').textContent = SF.CONFIG.APP_NAME;

  const send = (msg) => chrome.runtime.sendMessage(msg);

  async function getSettings() {
    const { settings } = await chrome.storage.local.get('settings');
    return Object.assign({ level: SF.CONFIG.DEFAULT_LEVEL, sendMetrics: false }, settings);
  }

  async function saveSettings(patch) {
    const s = Object.assign(await getSettings(), patch);
    await chrome.storage.local.set({ settings: s });
  }

  function renderLevels(level) {
    const box = $('levels');
    box.textContent = '';
    for (const l of SF.LEVELS) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'level';
      input.value = String(l.value);
      input.checked = l.value === level;
      input.addEventListener('change', () => saveSettings({ level: l.value }));
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = l.label;
      const desc = document.createElement('span');
      desc.className = 'desc';
      desc.textContent = l.desc;
      label.append(input, name, desc);
      box.appendChild(label);
    }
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
    const shared = (st.shared && st.shared.counts) || { spoiler: 0, related: 0, authors: 0 };
    $('c-spoiler').textContent = `${shared.spoiler} 件（初期 ${st.initial.spoiler}）`;
    $('c-related').textContent = `${shared.related} 件（初期 ${st.initial.related}）`;
    $('c-authors').textContent = `${shared.authors} 人（初期 ${st.initial.authors}）`;
    $('c-mine').textContent = `語 ${st.mine.spoiler + st.mine.related} 件・FF14 勢 ${st.mine.ff14} 人`;
    const when = st.shared && st.shared.fetchedAt ? new Date(st.shared.fetchedAt).toLocaleString('ja-JP') : '未取得';
    $('sync-info').textContent =
      `配布リストの最終取得: ${when}` + (st.pending ? `（未送信 ${st.pending} 件）` : '') + ` ・ 今日の送信 ${st.dailyUsed}/${SF.CONFIG.DAILY_LIMIT}`;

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
    const s = await getSettings();
    renderLevels(s.level);
    $('send-metrics').checked = !!s.sendMetrics;
    const st = await send({ type: 'getStatus' });
    if (st) renderStatus(st);
  }

  $('send-metrics').addEventListener('change', (e) => saveSettings({ sendMetrics: e.target.checked }));
  $('sync').addEventListener('click', async () => {
    $('sync').disabled = true;
    const st = await send({ type: 'syncNow' });
    $('sync').disabled = false;
    if (st) renderStatus(st);
  });
  $('open-site').addEventListener('click', () => chrome.tabs.create({ url: SF.CONFIG.SITE_URL }));
  $('clear-mine').addEventListener('click', async () => {
    if (!confirm('自分が登録した語をすべて取り消します。よろしいですか？')) return;
    await send({ type: 'clearMyWords' });
    refresh();
  });
  $('reset-metrics').addEventListener('click', async () => {
    await send({ type: 'resetMetrics' });
    refresh();
  });

  refresh();
})();
