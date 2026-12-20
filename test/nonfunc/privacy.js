// 非機能: 送るデータ。拡張機能からサーバーへの通信をすべて横取りし、
// 送るのが「語・種類・匿名 ID・操作」と「数だけの計測」だけで、投稿の本文・URL・ほかの人の名前が入らないことを確かめる。
// 投稿の ID は、自分で「ネタバレが見えた」を押した投稿のものだけ、数字として送る（2026-12-20 追加）。
// サーバーの代わりに、それらしい返事をするだけの差し替えを使う。本番には送らない。
//   node test/nonfunc/privacy.js
const assert = require('node:assert/strict');
const { launch } = require('../e2e/harness.js');
const TWEETS = [
  { id: '301', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライスにしました' },
  { id: '302', handle: 'sora_mog', name: 'そら', text: 'クリアした！ヴァルド城のところで泣いた' },
  { id: '303', handle: 'hikaru_tiamat', name: 'ひかる@Tiamat', text: '今日のスクショ', media: '#3a6ea5, #c0d6df' },
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

(async () => {
  const sent = [];
  const h = await launch({
    api: async (route) => {
      const r = route.request();
      sent.push({ url: r.url(), method: r.method(), body: r.postData() || '' });
      const p = new URL(r.url()).pathname;
      if (p === '/v1/version') return route.fulfill({ json: { list: 1, config: 0, checkSeconds: 60 } });
      if (p === '/v1/list') return route.fulfill({ json: { ok: true, version: 1, spoiler: [], related: [], authors: [], counts: { spoiler: 0, related: 0, authors: 0 } } });
      if (p === '/v1/report') return route.fulfill({ json: { ok: true, reporters: 1, published: false } });
      return route.fulfill({ json: { ok: true } });
    },
  });
  try {
    h.setFixture({ theme: 'light', tweets: TWEETS });
    await h.setLevel(0);
    // 1. X で文字を選んで登録（8 秒待ってから送る）
    const x = await h.ctx.newPage();
    await x.goto('https://x.com/home');
    await x.waitForTimeout(1500);
    await x.evaluate(() => {
      const t = [...document.querySelectorAll('[data-testid="tweetText"]')].find((n) => n.textContent.includes('ヴァルド城'));
      const node = t.firstChild;
      const i = node.textContent.indexOf('ヴァルド城');
      const r = document.createRange();
      r.setStart(node, i);
      r.setEnd(node, i + 5);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      t.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await x.click('.sf-sel-icon');
    // 2. 設定ページ相当の登録・FF14 勢の登録・「間違った語」・計測の送信
    const pop = await h.ctx.newPage();
    await pop.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
    await pop.evaluate(async () => {
      await chrome.runtime.sendMessage({ type: 'addWord', value: 'しんしゅつきぼつ', kind: 'related' });
      await chrome.runtime.sendMessage({ type: 'setAuthor', handle: 'hikaru_tiamat', isFF14: true });
      await chrome.runtime.sendMessage({ type: 'reportWrong', words: ['しんしゅつきぼつ'] });
    });

    await h.sw.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: Object.assign({}, settings, { sendMetrics: true }) });
    });
    await h.setLevel(3);
    await x.reload();
    await x.waitForTimeout(1500);
    // 3. 傘のメニューの「ネタバレが見えた」（1 件目の投稿）
    await x.bringToFront();
    const first = x.locator('article').first();
    await first.hover();
    await first.locator(':scope > .sf-menu-btn').click();
    await x.click('.sf-menu >> text=ネタバレが見えた');
    await x.waitForTimeout(500);
    await h.sw.evaluate(() => sendMetrics());
    await x.waitForTimeout(9500);
    await h.sw.evaluate(() => sync());
    await x.waitForTimeout(500);
  } finally {
    await h.ctx.close();
  }

  // ---- 中身を調べる ----
  const posts = sent.filter((s) => s.method === 'POST');
  const paths = new Set(sent.map((s) => new URL(s.url).pathname));
  console.log('通信:', sent.length, '件', [...paths].join(' '));
  const reports = posts.filter((s) => s.url.endsWith('/v1/report')).map((s) => JSON.parse(s.body));
  const metrics = posts.filter((s) => s.url.endsWith('/v1/metrics')).map((s) => JSON.parse(s.body));
  assert.ok(reports.length >= 3, `登録の報告が届いていない（${reports.length} 件）`);
  assert.ok(metrics.length >= 1, '計測が届いていない');

  for (const s of sent) {
    const u = new URL(s.url);
    assert.ok(['/v1/version', '/v1/list', '/v1/config', '/v1/report', '/v1/metrics', '/v1/entries'].includes(u.pathname), `知らない送り先: ${u.pathname}`);
    assert.equal(u.search === '' || /^\?[a-z]+=\d+$/.test(u.search), true, `URL に余計なもの: ${u.search}`);
  }
  const uids = new Set();
  for (const r of reports) {
    assert.deepEqual(Object.keys(r).sort(), ['action', 'kind', 'uid', 'value'], `報告に余計な項目: ${Object.keys(r)}`);
    assert.match(r.uid, UUID);
    uids.add(r.uid);
    assert.ok(['spoiler', 'related', 'author', 'post'].includes(r.kind), r.kind);
    if (r.kind === 'post') {
      // 「ネタバレが見えた」を押した投稿の ID だけ。数字だけで、URL や本文は付けない
      assert.equal(r.value, '301', `押していない投稿の ID を送った: ${r.value}`);
      continue;
    }
    // 語は正規化してから送る（ひらがなはカタカナに）
    assert.ok(['ヴァルド城', 'シンシュツキボツ', 'hikaru_tiamat'].includes(r.value), `登録していない値を送った: ${r.value}`);
  }
  assert.equal(uids.size, 1, '匿名 ID は 1 つ');
  assert.ok(reports.some((r) => r.kind === 'post' && r.value === '301'), '「ネタバレが見えた」の投稿 ID が届いていない');
  const numbersOnly = (o, at) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object') numbersOnly(v, `${at}.${k}`);
      else assert.equal(typeof v, 'number', `計測に数でない値: ${at}.${k}=${JSON.stringify(v)}`);
    }
  };
  for (const m of metrics) {
    assert.deepEqual(Object.keys(m).sort(), ['metrics', 'uid']);
    numbersOnly(m.metrics, 'metrics');
  }
  // 投稿の本文・登録していない人の名前・投稿の URL は、どこにも入っていない
  const all = sent.map((s) => decodeURIComponent(s.url) + ' ' + s.body).join('\n');
  for (const t of TWEETS) {
    assert.ok(!all.includes(t.text), `投稿の本文が送られた: ${t.text}`);
    if (t.handle !== 'hikaru_tiamat') assert.ok(!all.includes(t.handle), `登録していない人の名前が送られた: ${t.handle}`);
    assert.ok(!all.includes(`/status/${t.id}`), `投稿の URL が送られた: ${t.id}`);
    if (t.id !== '301') assert.ok(!all.includes(`"${t.id}"`), `「見えた」を押していない投稿の ID が送られた: ${t.id}`);
  }
  assert.ok(!/x\.com|twitter\.com/.test(all), 'X の URL が送られた');
  console.log(`報告 ${reports.length} 件・計測 ${metrics.length} 件、どれも語・種類・匿名 ID・操作と数だけ`);
  console.log('OK: 送るデータ（本文・URL・ほかの人の名前は送らない）');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
