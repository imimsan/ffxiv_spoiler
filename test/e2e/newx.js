// 新しい X（2026 年 11 月から順に配られている、data-testid のない画面）でも隠れることを確かめる。
// 2026-12-20 の報告「隠れない」: 本物の X で article は 17 件あるのに、見つけた投稿が 0 件だった。
// 旧 X の目印（article[data-testid="tweet"] など）しか持っていなかったため。
//   - 投稿を見つけて全部判定する（引用の article は外側の投稿の一部として数える）
//   - 本文の語を選んで登録すると、開いたままの画面ですぐ隠れる。再読み込みしても隠れたまま
//   - 強さ 5 では画像・動画に傘のカバーをかける
//   - ポップアップの数（見つけた投稿・判定・本文）が 0 にならない
// サーバーなしで動く（API はすべて 503）。
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const TWEETS = [
  { id: '401', handle: 'some_one', name: 'だれか', text: 'テストオーナーがこれ言ってるの草', media: '#3a6ea5, #c0d6df' },
  { id: '402', handle: 'other_one', name: 'ほか', text: '今日は晴れ', media: '#ffb703, #fb8500' },
  { id: '403', handle: 'third_one', name: 'さんにんめ', text: '引用するね', quote: { id: '401', handle: 'some_one', name: 'だれか', text: 'さっきのテストオーナーの話' } },
];
const actions = (p) => p.$$eval('article[data-sf-done]', (as) => as.map((a) => a.dataset.sfAction));
const ready = (p) => p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);

(async () => {
  const h = await launch();
  try {
    await h.setLevel(3);
    await h.sw.evaluate(() => chrome.storage.local.remove(['myWords', 'pending']));
    h.setFixture({ theme: 'dark', tweets: TWEETS, newX: true });
    const p = await h.ctx.newPage();
    await p.goto('https://x.com/home');
    await ready(p);
    assert.equal(await p.$$eval('article', (as) => as.length), 4, '引用を含めて article は 4 つ');
    assert.deepEqual(await actions(p), ['show', 'show', 'show'], '登録する前は隠れていない');

    // 判定は 3 件とも済んでいる（本物の X では、目印が当たらず 0 件だった）
    assert.equal(await p.$$eval('article[data-sf-done]', (as) => as.length), 3);

    // 本文の語を選んで登録 → 語を含む投稿（引用の中にある投稿も）がすぐ隠れる
    await p.evaluate((w) => {
      const t = document.querySelector('[id$="-text"]');
      const node = t.firstChild;
      const start = node.textContent.indexOf(w);
      const r = document.createRange();
      r.setStart(node, start);
      r.setEnd(node, start + w.length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }, 'テストオーナー');
    await p.dispatchEvent('[id$="-text"] >> nth=0', 'mouseup');
    await p.waitForSelector('.sf-sel-icon');
    await p.click('.sf-sel-icon');
    await p.waitForSelector('.sf-toast');
    await p.waitForFunction(() => document.querySelectorAll('article[data-sf-action="hide"]').length === 2, null, { timeout: 3000 });
    assert.deepEqual(await actions(p), ['hide', 'show', 'hide'], '語を含む 2 件がすぐ隠れる');
    assert.ok(await p.$eval('article[data-sf-action="hide"]', (a) => !!a.querySelector('.sf-ph')), '隠した投稿には「表示する」の案内を出す');
    await p.reload();
    await ready(p);
    assert.deepEqual(await actions(p), ['hide', 'show', 'hide'], '再読み込みのあとも隠れたまま');

    // 投稿にマウスを乗せると傘のボタンが出て、メニューから「FF14 勢に登録」できる
    const second = p.locator('article[data-sf-done] >> nth=1');
    assert.equal(await second.locator('.sf-menu-btn').isVisible(), false, 'ふだんは傘のボタンを出さない');
    await second.hover();
    await second.locator('.sf-menu-btn').waitFor({ state: 'visible' });
    const btnBox = await second.locator('.sf-menu-btn').boundingBox();
    const artBox = await second.boundingBox();
    assert.ok(btnBox.x >= artBox.x && btnBox.y + btnBox.height <= artBox.y + artBox.height + 1, '傘のボタンは投稿の中に出る');
    await second.locator('.sf-menu-btn').click();
    await p.waitForSelector('.sf-menu');
    assert.equal(p.url(), 'https://x.com/home', '傘を押しても投稿は開かない');
    await p.click('.sf-menu >> text=@other_one を FF14 勢に登録');
    await p.waitForSelector('.sf-toast');
    assert.match(await p.textContent('.sf-toast'), /FF14 勢に登録しました/);
    await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]')[1].dataset.sfAction !== 'show');
    const manual = await h.sw.evaluate(async () => (await chrome.storage.local.get('manualAuthors')).manualAuthors);
    assert.equal(JSON.stringify(manual).includes('other_one'), true, '手元に FF14 勢として保存する');

    // 強さ 5: 語を含まない投稿でも、画像・動画には傘のカバーをかける
    await h.sw.evaluate(() => chrome.storage.local.remove(['myWords', 'manualAuthors', 'pending']));
    await h.setLevel(5);
    await p.reload();
    await ready(p);
    assert.deepEqual((await actions(p)).slice(0, 2), ['blurMedia', 'blurMedia'], '画像つきの 2 件にカバー');
    const cover = await p.$eval('article[data-sf-action="blurMedia"] [id$="-attachments"]', (m) => getComputedStyle(m, '::after').content);
    assert.match(cover, /ネタバレの可能性/, '画像にカバーがかかる');
    // ホームは「フォロー中」で開き、おすすめユーザーの枠は出さない（新しい X には primaryColumn や UserCell の目印がない）
    h.setFixture({ theme: 'dark', tweets: TWEETS, newX: true, extras: true });
    const q = await h.ctx.newPage();
    await q.goto('https://x.com/home');
    await ready(q);
    await q.waitForFunction(() => document.querySelectorAll('[role=tab]')[1].getAttribute('aria-selected') === 'true', null, { timeout: 4000 });
    const shown = (id) => q.$eval(id, (e) => getComputedStyle(e).display !== 'none');
    assert.equal(await shown('#reco-cell'), false, 'タイムラインの「おすすめユーザー」');
    assert.equal(await shown('#reco-side'), false, '右の列の「おすすめユーザー」');
    assert.equal(await shown('#keep-side'), true, 'ほかの枠は出したまま');

    console.log('OK: 新しい X の画面（見つける・判定・登録ですぐ隠れる・再読み込み・傘のボタンとメニュー・強さ 5 の画像カバー・ポップアップの数）');
    await p.close();
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
