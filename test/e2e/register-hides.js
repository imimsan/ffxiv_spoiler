// 「登録してもフィルターがかからない」の再現と確認（2026-12-20 の報告）。
//   X（ダーク表示）で、画像つき投稿の本文の語を選んで「ネタバレに追加」したとき:
//   - 守っているとき（強さ 3・1）: 開いたままの画面で、すぐにその投稿が隠れる。再読み込みしても隠れたまま
//   - オフのとき: 隠れない（仕様どおり）。そのかわり通知に「いまは傘を閉じているので、この画面では隠しません」と書く
// サーバーなしで動く（API はすべて 503。登録は手元にすぐ効く）。
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const TWEETS = [
  { id: '301', handle: 'some_one', name: 'だれか', text: 'テストオーナーがこれ言ってるの草', media: '#3a6ea5, #c0d6df' },
  { id: '302', handle: 'other_one', name: 'ほか', text: '今日は晴れ' },
  { id: '303', handle: 'third_one', name: 'さんにんめ', text: 'さっきのテストオーナーの話' },
];

async function selectAndAdd(p, word) {
  await p.evaluate((w) => {
    const t = document.querySelector('[data-testid="tweetText"]');
    const node = t.firstChild;
    const start = node.textContent.indexOf(w);
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, start + w.length);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }, word);
  await p.dispatchEvent('[data-testid="tweetText"] >> nth=0', 'mouseup');
  await p.waitForSelector('.sf-sel-icon');
  await p.click('.sf-sel-icon');
  await p.waitForSelector('.sf-toast');
  return p.textContent('.sf-toast');
}
const actions = (p) => p.$$eval('article', (as) => as.map((a) => a.dataset.sfAction));

(async () => {
  const h = await launch();
  try {
    for (const level of [3, 1, 0]) {
      await h.setLevel(level);
      await h.sw.evaluate(() => chrome.storage.local.remove(['myWords', 'pending']));
      h.setFixture({ theme: 'dark', tweets: TWEETS });
      const p = await h.ctx.newPage();
      await p.goto('https://x.com/home');
      await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);
      assert.deepEqual(await actions(p), ['show', 'show', 'show'], '登録する前は隠れていない');
      const note = await selectAndAdd(p, 'テストオーナー');
      if (level > 0) {
        await p.waitForFunction(() => document.querySelectorAll('article[data-sf-action="hide"]').length === 2, null, { timeout: 3000 });
        assert.deepEqual(await actions(p), ['hide', 'show', 'hide'], `強さ ${level}: 開いたままの画面ですぐ隠れる（語を含む 2 件）`);
        assert.doesNotMatch(note, /オフ/);
      } else {
        await p.waitForTimeout(1000);
        assert.deepEqual(await actions(p), ['show', 'show', 'show'], 'オフのときは隠さない');
        assert.match(note, /いまは傘を閉じているので、この画面では隠しません/, 'オフのときは通知でそう伝える');
      }
      await p.reload();
      await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);
      const after = await actions(p);
      assert.deepEqual(after, level > 0 ? ['hide', 'show', 'hide'] : ['show', 'show', 'show'], `強さ ${level}: 再読み込みのあとも同じ`);
      console.log(`強さ ${level}: 登録直後 → ${after.join(', ')}（通知: ${note.replace(/取り消す.*$/, '')}）`);
      await p.close();
    }
    console.log('OK: 語を登録すると、開いたままの画面ですぐ隠れる（オフのときは隠さないと知らせる）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
