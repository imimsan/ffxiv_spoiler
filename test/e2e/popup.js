// 新しいポップアップ（仕様 2.23）の操作を確かめる（サーバーなしで動く。API はすべて 503）。
//   - 大きな傘がスイッチ。オフは 5 秒数えてから（その間にもう一度押す・取り消す・Esc で取り消し）。オフから押すとすぐ前の強さ
//   - 3 つの強さ（ゆるめ=1・ふつう=3・がっちり=5）と矢印キー。2・4 は「細かく」を開いて見せる
//   - その場で語を登録 → 8 秒の間に「関連語にする」「取り消す」（取り置き中なので何も送らない）
//   - オフのときは登録の欄が最初から開いている
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

(async () => {
  const sent = [];
  let online = false; // true の間だけ、版番号と配布リストに答える（「今すぐ更新」の確認用）
  const h = await launch({
    api: (r) => {
      const u = r.request().url();
      sent.push(u);
      if (online && u.includes('/v1/version')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ list: 'v-test', config: null }) });
      if (online && u.includes('/v1/list')) {
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: 'v-test', spoiler: [], related: [], authors: [], counts: { spoiler: 0, related: 0, authors: 0 } }) });
      }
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

    // 大きな傘がスイッチ（2026-12-20 の決定）。押すと 5 秒数えてからオフ。数えている間にもう一度押すと取り消し
    assert.equal(await pop.textContent('#status'), '守っています');
    assert.equal(await pop.$eval('#power', (e) => e.tagName), 'BUTTON');
    assert.equal(await pop.getAttribute('#power', 'role'), 'switch');
    assert.equal(await pop.getAttribute('#power', 'aria-checked'), 'true');
    assert.equal(await pop.getAttribute('.preset[aria-checked="true"]', 'data-level'), '3');
    assert.equal(await pop.$('#cleared'), null, '「ストーリーをクリアした」ボタンはもうない');
    // マウスを乗せると、押せることが分かるように少し浮き上がる
    const before = await pop.$eval('#power', (e) => getComputedStyle(e).transform);
    await pop.hover('#power');
    await pop.waitForTimeout(300);
    assert.notEqual(await pop.$eval('#power', (e) => getComputedStyle(e).transform), before, '乗せると動く');
    // 押す → 数え始める。すぐにはオフにしない。もう一度押すと取り消し
    await pop.click('#power');
    await pop.waitForSelector('#power.counting');
    assert.match(await pop.textContent('#status'), /^[45] 秒後にオフにします$/);
    assert.ok(await pop.isVisible('#power-cancel'));
    await pop.waitForTimeout(1500);
    await settled((s) => s.level === 3);
    assert.equal((await settings()).level, 3, '数えている間はオフにしない');
    await pop.click('#power');
    assert.ok(!(await pop.$eval('#power', (e) => e.classList.contains('counting'))), 'もう一度押すと取り消し');
    assert.match(await pop.textContent('#status-sub'), /取り消しました/);
    await pop.waitForTimeout(5000);
    assert.equal((await settings()).level, 3, '取り消したら 5 秒たってもオンのまま');
    // 「取り消す」ボタン・Esc でも取り消せる
    await pop.click('#power');
    await pop.click('#power-cancel');
    assert.ok(await pop.isHidden('#power-cancel'));
    await pop.focus('#power');
    await pop.keyboard.press('Enter');
    await pop.waitForSelector('#power.counting');
    await pop.keyboard.press('Escape');
    assert.ok(!(await pop.$eval('#power', (e) => e.classList.contains('counting'))), 'Esc で取り消し');
    // 押して 5 秒待つとオフ。前の強さを覚えておく
    const t0 = Date.now();
    await pop.click('#power');
    await pop.waitForSelector('#power.off', { timeout: 8000 });
    assert.ok(Date.now() - t0 >= 4800, `5 秒数えてからオフ（${Date.now() - t0} ms）`);
    await settled((x) => x.level === 0 && x.clearedAt);
    assert.equal((await settings()).level, 0);
    assert.equal((await settings()).lastLevel, 3);
    assert.ok((await settings()).clearedAt > 0);
    assert.equal(await pop.textContent('#status'), 'オフ');
    assert.equal(await pop.getAttribute('#power', 'aria-checked'), 'false');
    assert.ok(await pop.isHidden('#strength'), 'オフのときは強さを出さない');
    // オフから押すと、すぐ前の強さで守る
    await pop.click('#power');
    await pop.waitForSelector('#power:not(.off)');
    await settled((x) => x.level === 3);
    assert.equal((await settings()).level, 3, 'すぐ前の強さに戻る');
    assert.ok(!(await pop.$eval('#power', (e) => e.classList.contains('counting'))), 'オンにするときは数えない');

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

    // 「みんなの登録」の 4 つの数は、カーソルを乗せても、キーボードで選んでも説明が出る。Esc で閉じる
    await pop.click('#stats-box summary');
    const tipShown = (id) => pop.$eval(`#${id}`, (e) => getComputedStyle(e).display !== 'none');
    for (const [label, id, re] of [
      ['確定語', 'tip-spoiler', /ネタバレそのもの/],
      ['関連語', 'tip-related', /強さ 2 から/],
      ['FF14 勢', 'tip-authors', /強さ 5 では/],
      ['自分の登録', 'tip-mine', /あなたがこの端末で/],
    ]) {
      const tile = `.stat[aria-describedby="${id}"]`;
      assert.equal(await tipShown(id), false, `${label}: 最初は説明を出さない`);
      assert.match(await pop.textContent(`#${id}`), re);
      assert.match(await pop.$eval(tile, (e) => e.textContent), new RegExp(label));
      await pop.hover(tile);
      assert.equal(await tipShown(id), true, `${label}: カーソルで説明が出る`);
      // 吹き出しがポップアップの幅（360px）からはみ出さない
      const box = await pop.$eval(`#${id}`, (e) => e.getBoundingClientRect().toJSON());
      assert.ok(box.left >= 0 && box.right <= 360, `${label}: はみ出し ${JSON.stringify(box)}`);
      await pop.mouse.move(0, 0);
      assert.equal(await tipShown(id), false);
    }
    await pop.focus('#stats-box summary');
    await pop.keyboard.press('Tab');
    assert.equal(await pop.evaluate(() => document.activeElement.getAttribute('aria-describedby')), 'tip-spoiler');
    assert.equal(await tipShown('tip-spoiler'), true, 'キーボードで選んでも説明が出る');
    await pop.keyboard.press('Tab');
    assert.equal(await tipShown('tip-spoiler'), false);
    assert.equal(await tipShown('tip-related'), true);
    await pop.keyboard.press('Escape');
    assert.equal(await tipShown('tip-related'), false, 'Esc で閉じる');
    await pop.keyboard.press('Shift+Tab');
    await pop.keyboard.press('Tab');
    assert.equal(await tipShown('tip-related'), true, '選び直すとまた出る');

    // 「今すぐ更新」は押したら結果を出す（つながらない・受け取った・変わりなし）
    await pop.click('#sync');
    await pop.waitForSelector('#sync-msg:not(.hidden)');
    assert.match(await pop.textContent('#sync-msg'), /つながりませんでした/);
    online = true;
    await pop.click('#sync');
    await pop.waitForFunction(() => /新しい登録を受け取りました/.test(document.getElementById('sync-msg').textContent));
    await pop.click('#sync');
    await pop.waitForFunction(() => /新しい登録はありませんでした/.test(document.getElementById('sync-msg').textContent));
    assert.equal(await pop.getAttribute('#sync-msg', 'role'), 'status', '読み上げにも伝わる');
    online = false;

    // オフ（クリア後）は登録の欄が開いている
    await h.setLevel(0);
    await pop.reload();
    await pop.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);
    assert.ok(await pop.evaluate(() => document.getElementById('add-box').open));
    assert.equal(await pop.textContent('#status'), 'オフ');
    console.log('OK: ポップアップ（傘でオン・オフ・オフは 5 秒数えてから・取り消し・3 つの強さ・その場で登録と取り消し・4 つの数の説明・今すぐ更新の結果）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
