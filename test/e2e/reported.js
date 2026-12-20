// みんなの「ネタバレが見えた」（2026-12-20 追加）。
// 別々の人が「ネタバレが見えた」を押してそろった投稿は、サーバーが ID を配り、ほかの人の画面でも隠れる。
//   - 配られた投稿は、どの強さでも隠す（理由「ほかの人が「ネタバレが見えた」と報告」）。その投稿の引用も隠す
//   - 配られていない投稿は隠さない
//   - 「表示する」で見たあとの「隠す必要なかった」は、その投稿に「間違い」を 1 票送る
// サーバーの代わりに差し替えで答える（本番には送らない）。
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const TWEETS = [
  { id: '901', handle: 'a_user', name: 'だれか', text: '今日のごはん' },
  { id: '902', handle: 'b_user', name: 'ほか', text: '画像だけのネタバレ', media: '#123, #456' },
  { id: '903', handle: 'c_user', name: 'さんにんめ', text: 'これ見て', quote: { id: '902', handle: 'b_user', name: 'ほか', text: '画像だけのネタバレ' } },
];

(async () => {
  const reports = [];
  const h = await launch({
    api: (route) => {
      const r = route.request();
      const p = new URL(r.url()).pathname;
      if (p === '/v1/version') return route.fulfill({ json: { list: 7, config: 0, checkSeconds: 60 } });
      if (p === '/v1/list') {
        return route.fulfill({ json: { version: 7, spoiler: enc([]), related: enc([]), authors: enc([]), posts: enc(['902']), counts: { spoiler: 0, related: 0, authors: 0, posts: 1 } } });
      }
      if (p === '/v1/report') reports.push(JSON.parse(r.postData() || '{}'));
      return route.fulfill({ json: { ok: true, reporters: 1, published: false } });
    },
  });
  try {
    await h.sw.evaluate(() => sync());
    for (const level of [1, 3]) {
      await h.setLevel(level);
      h.setFixture({ theme: 'light', tweets: TWEETS });
      const p = await h.ctx.newPage();
      await p.goto('https://x.com/home');
      await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);
      const acts = await p.$$eval('article[data-sf-done]', (as) => as.map((a) => a.dataset.sfAction));
      assert.deepEqual(acts, ['show', 'hide', 'hide'], `強さ ${level}: 配られた投稿とその引用を隠す`);
      assert.match(await p.textContent('article >> nth=1'), /ほかの人が「ネタバレが見えた」と報告/);
      if (level === 3) {
        // 見たあとの「隠す必要なかった」で「間違い」を送る
        const a = p.locator('article').nth(1);
        await a.locator('.sf-ph button:has-text("表示する")').click();
        await a.locator('button:has-text("隠す必要なかった")').click();
        await p.waitForTimeout(500);
        assert.ok(reports.some((r) => r.kind === 'post' && r.value === '902' && r.action === 'wrong'), JSON.stringify(reports));
      }
      await p.close();
    }
    console.log('OK: みんなの「ネタバレが見えた」（そろった投稿と引用を隠す・隠す必要なかったで間違いを送る）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
