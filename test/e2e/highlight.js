// 開いた投稿で、隠すもとになった語に色を付ける（2026-12-20）。
//   - 開く前（カバー）は語を出さない・色も付けない
//   - 「5 秒だけ見る」「表示する」で開いたら、本文と引用の中のその語に色を付ける（表記ゆれも）
//   - 帯で、どちらの語で隠していたかを色の名前で伝える（語そのものは帯に書かない）
//   - X の要素は書き換えない（読み上げが変わらない）。X が本文を描き直しても付け直す
//   - FF14の話題の語は青。黄色だと「FF14」までネタバレ語に見える（2026-12-23 の報告）
//   - 絵文字のうしろの語でも、印の位置がずれない（同じ報告。「FF14」の印が 1 文字うしろに付いていた）
//   - 旧 X・新 X
// サーバーの代わりに差し替えで答える（本番には送らない）
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const TWEETS = [
  { id: '971', handle: 'a_user', name: 'いちばん', text: '8.0 クリアした。ｳﾞｧﾙﾄﾞ の正体に驚いた、ヴァルドすごい' },
  { id: '972', handle: 'b_user', name: 'にばんめ', text: 'これ見て', quote: { id: '700', handle: 'q_user', name: 'いんよう', text: 'ヴァルドのところで泣いた' } },
  { id: '973', handle: 'c_user', name: 'さんばん', text: '今日は白銀の塔に行った' },
  { id: '974', handle: 'd_user', name: 'よんばん', text: 'ふつうの投稿' },
  { id: '975', handle: 'e_user', name: 'ごばんめ', text: '⚠️記念に比較🥳👨‍👩‍👧 #白銀の塔 #白銀の塔SS' },
];

(async () => {
  const h = await launch({
    api: (route) => {
      const p = new URL(route.request().url()).pathname;
      if (p === '/v1/version') return route.fulfill({ json: { list: 21, config: 0, checkSeconds: 60 } });
      if (p === '/v1/list') {
        return route.fulfill({ json: { version: 21, spoiler: enc(['ヴァルド']), related: enc(['白銀ノ塔']) /* サーバーは表記をそろえた形で配る */, authors: enc([]), posts: enc([]), counts: { spoiler: 1, related: 1, authors: 0, posts: 0 } } });
      }
      return route.fulfill({ json: { ok: true, reporters: 1, published: false } });
    },
  });
  // ページ側から、色を付けた範囲の文字を読む
  const marks = (p, name = 'sf-word') =>
    p.evaluate((k) => {
      const hl = CSS.highlights.get(k);
      return hl ? [...hl].filter((r) => r.startContainer.isConnected).map((r) => r.toString()) : [];
    }, name);
  try {
    await h.sw.evaluate(() => sync());
    await h.setLevel(2);
    for (const newX of [false, true]) {
      const tag = newX ? '新 X' : '旧 X';
      h.setFixture({ theme: 'light', newX, tweets: TWEETS });
      const p = await h.ctx.newPage();
      await p.goto('https://x.com/home');
      await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length >= 5);
      const acts = await p.$$eval('article[data-sf-done]', (as) => as.map((a) => a.dataset.sfAction));
      assert.deepEqual(acts, ['hide', 'hide', 'hide', 'show', 'hide'], `${tag}: ${acts}`);
      assert.deepEqual(await marks(p), [], `${tag}: 開く前は色を付けない`);
      assert.doesNotMatch(await p.textContent('article[data-sf-done] >> nth=0 >> .sf-ph'), /ヴァルド/, 'カバーに語を出さない');
      const html0 = await p.$eval('article[data-sf-done] >> nth=0', (a) => a.querySelector('.text').innerHTML);

      // 5 秒だけ見る: 表記ゆれ（半角カナ・空白）も含めて、本文の 2 か所に色が付く
      await p.locator('article[data-sf-done]').nth(0).locator('.sf-ph button:has-text("5 秒だけ見る")').click();
      await p.waitForTimeout(300);
      assert.deepEqual(await marks(p), ['ｳﾞｧﾙﾄﾞ', 'ヴァルド'], `${tag}: 5 秒だけ見る`);
      const bar = await p.textContent('.sf-revealbar .sf-msg');
      assert.equal(bar, '5 秒だけ表示しています黄色の語（ネタバレ語）で隠していました');
      assert.doesNotMatch(bar, /ヴァルド/, '帯に語を書かない');
      assert.equal(await p.$eval('article[data-sf-done] >> nth=0', (a) => a.querySelector('.text').innerHTML), html0, 'X の要素を書き換えない（読み上げは同じ）');
      if (!newX) await p.locator('article[data-sf-done]').nth(0).screenshot({ path: '/tmp/shots/hl-peek.png' });

      // X が本文を描き直しても付け直す
      await p.evaluate(() => {
        const t = document.querySelector('article .text');
        t.replaceWith(t.cloneNode(true));
      });
      await p.waitForTimeout(400);
      assert.deepEqual(await marks(p), ['ｳﾞｧﾙﾄﾞ', 'ヴァルド'], `${tag}: 描き直したあと`);

      // 「このまま表示」→ 開いたままでも色はそのまま
      await p.click('.sf-revealbar button:has-text("このまま表示")');
      await p.waitForTimeout(300);
      assert.deepEqual(await marks(p), ['ｳﾞｧﾙﾄﾞ', 'ヴァルド']);
      assert.equal(await p.textContent('article[data-sf-done] >> nth=0 >> .sf-revealbar .sf-msg'), '黄色の語（ネタバレ語）で隠していました');
      // 「隠す」で戻すと色も消える
      await p.click('article[data-sf-done] >> nth=0 >> .sf-revealbar button:text-is("隠す")');
      await p.waitForTimeout(300);
      assert.deepEqual(await marks(p), [], `${tag}: 隠し直したら色を消す`);

      // 表示する（引用の中の語）
      await p.locator('article[data-sf-done]').nth(1).locator('.sf-ph button:has-text("表示する")').click();
      await p.waitForTimeout(300);
      assert.deepEqual(await marks(p), ['ヴァルド'], `${tag}: 引用の中の語`);
      if (!newX) await p.locator('article[data-sf-done]').nth(1).screenshot({ path: '/tmp/shots/hl-quote.png' });

      // FF14の話題の語で隠した投稿
      await p.locator('article[data-sf-done]').nth(2).locator('.sf-ph button:has-text("表示する")').click();
      await p.waitForTimeout(300);
      assert.deepEqual(await marks(p, 'sf-topic'), ['白銀の塔'], `${tag}: FF14の話題の語は青`);
      assert.ok(!(await marks(p)).includes('白銀の塔'), `${tag}: ネタバレ語の黄にはしない`);
      assert.equal(await p.textContent('article[data-sf-done] >> nth=2 >> .sf-revealbar .sf-msg'), '青色の語（FF14の話題の語）で隠していました');
      // 絵文字（1 文字で length が 2 以上）のうしろでも、語にぴったり付く
      await p.locator('article[data-sf-done]').nth(4).locator('.sf-ph button:has-text("表示する")').click();
      await p.waitForTimeout(300);
      assert.deepEqual(await marks(p, 'sf-topic'), ['白銀の塔', '白銀の塔', '白銀の塔'], `${tag}: 絵文字のうしろ`);
      await p.locator('article[data-sf-done]').nth(4).screenshot({ path: `/tmp/shots/hl-topic-${newX ? 'new' : 'old'}.png` });
      await p.close();
    }
    console.log('OK: 開いた投稿で隠すもとになった語に色を付ける（5 秒だけ見る・表示する・引用・表記ゆれ・描き直し・FF14の話題の語、旧 X・新 X）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
