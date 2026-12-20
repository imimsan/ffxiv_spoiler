// 新しいポップアップ（仕様 2.23）の操作を確かめる（サーバーなしで動く。API はすべて 503）。
//   - 大きな傘は表示だけ（押せない）。オフは「ストーリーをクリアした」を確かめてからだけ。オフから「また守り始める」で前の強さ
//   - 3 つの強さ（ゆるめ=1・ふつう=3・がっちり=5）と矢印キー。2・4 は「細かく」を開いて見せる
//   - その場で語を登録 → 8 秒の間に「関連語にする」「取り消す」（取り置き中なので何も送らない）
//   - オフのときは登録の欄が最初から開いている
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

(async () => {
  const sent = [];
  const h = await launch({
    api: (r) => {
      sent.push(r.request().url());
      return r.fulfill({ status: 503, body: '' });
    },
  });
  const settings = () => h.sw.evaluate(() => chrome.storage.local.get('settings').then((s) => s.settings || {}));
  // 保存が終わるまで少し待ってから確かめる（画面の書き換えと保存の順番がずれることがある）
  const settled = async (fn) => {
    for (let i = 0; i < 50 && !fn(await settings()); i++) await new Promise((r) => setTimeout(r, 100));
  };
  const myWords = () =>
    h.sw.evaluate(async () => SF.decode((await chrome.storage.local.get('myWords')).myWords, []).map((w) => `${w.kind}:${w.raw}`));
  try {
    await h.setLevel(3);
    const pop = await h.ctx.newPage();
    await pop.setViewportSize({ width: 360, height: 600 });
    const url = `chrome-extension://${h.extId}/src/popup/popup.html`;
    await pop.goto(url);
    await pop.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);

    // X 以外のタブ（ここではポップアップ自身）では、数の代わりに案内を出す
    await pop.waitForFunction(() => /X を開くと/.test(document.getElementById('tabcount-box').textContent));

    // 大きな傘は表示だけ。押せる部品ではない（仕様 2.23）
    assert.equal(await pop.textContent('#status'), '守っています');
    assert.equal(await pop.$eval('#power', (e) => e.tagName), 'DIV');
    assert.equal(await pop.getAttribute('.preset[aria-checked="true"]', 'data-level'), '3');
    // 「ストーリーをクリアした」は一度確かめる。「まだ」なら何も変えない
    await pop.click('#cleared');
    await pop.waitForSelector('#cleared-confirm:not(.hidden)');
    assert.equal(await pop.getAttribute('#cleared', 'aria-expanded'), 'true');
    assert.equal((await settings()).level, 3, '押しただけではオフにしない');
    await pop.click('#cleared-no');
    assert.ok(await pop.isHidden('#cleared-confirm'));
    assert.equal((await settings()).level, 3);
    await pop.click('#cleared');
    await pop.click('#cleared-yes');
    await pop.waitForSelector('#power.off');
    await settled((x) => x.level === 0 && x.clearedAt);
    assert.equal((await settings()).level, 0);
    assert.equal((await settings()).lastLevel, 3);
    assert.ok((await settings()).clearedAt > 0);
    assert.equal(await pop.textContent('#status'), 'オフ');
    assert.ok(await pop.isHidden('#strength'), 'オフのときは強さを出さない');
    // 「また守り始める」で前の強さに戻る
    await pop.click('#resume');
    await pop.waitForSelector('#power:not(.off)');
    await settled((x) => x.level === 3);
    assert.equal((await settings()).level, 3, '前の強さに戻る');
    assert.ok(await pop.isHidden('#resume'));

    // 3 つの強さと矢印キー
    await pop.click('.preset[data-level="5"]');
    await pop.waitForSelector('.preset[data-level="5"][aria-checked="true"]');
    assert.equal((await settings()).level, 5);
    await pop.focus('.preset[data-level="5"]');
    await pop.keyboard.press('ArrowLeft');
    await pop.waitForSelector('.preset[data-level="3"][aria-checked="true"]');
    assert.equal(await pop.evaluate(() => document.activeElement.dataset.level), '3', 'フォーカスも動く');
    assert.equal(await pop.$$eval('.preset[tabindex="0"]', (a) => a.length), 1, 'Tab で止まるのは 1 つだけ');
    // 2 は 3 つの中にないので「細かく」を開く
    await h.setLevel(2);
    await pop.reload();
    await pop.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);
    assert.equal(await pop.$$eval('.preset[aria-checked="true"]', (a) => a.length), 0);
    assert.ok(await pop.evaluate(() => document.getElementById('fine').open), '2 のときは「細かく」を開いて見せる');
    assert.match(await pop.textContent('#status-sub'), /レベル 2/);

    // その場で登録 → 関連語にする → 取り消す
    await pop.click('#add-box summary');
    await pop.fill('#add-word', 'ab');
    await pop.click('#add-go');
    await pop.waitForSelector('#toast:not(.hidden)');
    assert.match(await pop.textContent('#toast-text'), /3 文字以上/);
    await pop.fill('#add-word', 'テストノゴ');
    await pop.press('#add-word', 'Enter');
    await pop.waitForFunction(() => /確定語に登録しました/.test(document.getElementById('toast-text').textContent));
    assert.deepEqual(await myWords(), ['spoiler:テストノゴ']);
    assert.equal(await pop.inputValue('#add-word'), '', '登録したら欄を空にする');
    await pop.click('#toast-actions button:has-text("関連語にする")');
    await pop.waitForFunction(() => /関連語に登録しました/.test(document.getElementById('toast-text').textContent));
    assert.deepEqual(await myWords(), ['related:テストノゴ']);
    await pop.click('#toast-actions button:has-text("取り消す")');
    await pop.waitForFunction(() => /取り消しました/.test(document.getElementById('toast-text').textContent));
    assert.deepEqual(await myWords(), []);
    await pop.waitForTimeout(500);
    assert.equal(sent.filter((u) => u.includes('/v1/report')).length, 0, '8 秒以内に取り消した語は送らない');

    // オフ（クリア後）は登録の欄が開いている
    await h.setLevel(0);
    await pop.reload();
    await pop.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);
    assert.ok(await pop.evaluate(() => document.getElementById('add-box').open));
    assert.equal(await pop.textContent('#status'), 'オフ');
    console.log('OK: ポップアップ（オフは確かめてから・また守り始める・3 つの強さ・その場で登録と取り消し）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
