// 「FF14 勢から外す人」（2026-12-20 の決定。前の「FF14 勢ではない」を、手動登録とは別の欄にした）
//   - 設定ページ: 「FF14 勢の手動登録」と「FF14 勢から外す人」は別の欄。同じ人を反対の欄に入れると移る
//   - X の傘のメニュー: その人の状態で「登録」「外す」「取り消す」「外すのをやめる」のどれか 1 つだけ出す。「@… を FF14 勢から外す」で、その人の投稿がすぐ出る。ネタバレ語を含む投稿は隠したまま
//   - 外すと、みんなの登録に「この人は FF14 勢ではない」（wrong）を送る
// サーバーなしで動く（API の受け取りはここでまねる。本番には送らない）。
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const TWEETS = [
  { id: '501', handle: 'friend_ff', name: 'ともだち', text: '今日のごはん' },
  { id: '502', handle: 'friend_ff', name: 'ともだち', text: 'テストヒミツ のところで泣いた' },
  { id: '503', handle: 'other_one', name: 'ほか', text: '晴れ' },
  { id: '504', handle: 'hikaru_t', name: 'ひかる@Tiamat', text: '今日もがんばる' },
];

(async () => {
  const reports = [];
  const h = await launch({
    api: (r) => {
      if (r.request().url().includes('/v1/report')) reports.push(JSON.parse(r.request().postData() || '{}'));
      return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
    },
  });
  try {
    await h.setLevel(4);
    await h.sw.evaluate(async () => {
      await chrome.storage.local.set({ myWords: SF.encode([{ v: SF.normalize('テストヒミツ'), raw: 'テストヒミツ', kind: 'spoiler', t: Date.now() }]) });
    });

    // 設定ページ: 別々の欄。登録 → 反対の欄に入れると移る
    const o = await h.ctx.newPage();
    await o.goto(`chrome-extension://${h.extId}/src/options/options.html`);
    await o.fill('#author-handle', '@Friend_FF');
    await o.click('#author-form button[type=submit]');
    await o.waitForFunction(() => /@friend_ff/.test(document.getElementById('authors').textContent));
    assert.equal(await o.textContent('#author-count'), '1 人');
    assert.equal(await o.textContent('#exclude-count'), '0 人');
    await o.fill('#exclude-handle', 'friend_ff');
    await o.click('#exclude-form button[type=submit]');
    await o.waitForFunction(() => /@friend_ff/.test(document.getElementById('excludes').textContent));
    assert.doesNotMatch(await o.textContent('#authors'), /friend_ff/, '外す欄に入れたら、登録の欄から消える');
    assert.match(await o.textContent('#exclude-msg'), /FF14 勢から外しました/);
    await o.click('#excludes button:has-text("外すのをやめる")');
    await o.waitForFunction(() => document.getElementById('exclude-count').textContent === '0 人');

    // X: 手で FF14 勢に登録した人（強さ 4 で丸ごと隠れる）を、傘のメニューから外す
    await o.fill('#author-handle', 'friend_ff');
    await o.click('#author-form button[type=submit]');
    await o.waitForFunction(() => document.getElementById('author-count').textContent === '1 人');
    h.setFixture({ theme: 'light', tweets: TWEETS });
    const p = await h.ctx.newPage();
    await p.goto('https://x.com/home');
    const actions = () => p.$$eval('article[data-sf-done]', (as) => as.map((a) => a.dataset.sfAction));
    await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 4);
    assert.deepEqual((await actions()).slice(0, 3), ['hide', 'hide', 'show']);
    // 隠れた投稿を「表示する」で見たあと、「FF14 勢から外す（みんなに報告）」
    const first = p.locator('article >> nth=0');
    await first.locator('.sf-ph button:has-text("表示する")').click();
    await first.locator('button:has-text("FF14 勢から外す")').click();
    await p.waitForSelector('.sf-toast');
    assert.match(await p.textContent('.sf-toast'), /FF14 勢から外しました/);
    await p.reload();
    await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 4);
    assert.deepEqual((await actions()).slice(0, 3), ['show', 'hide', 'show'], '外した人の投稿は出る。ネタバレ語を含む投稿は隠したまま');
    // 傘のメニューは、その人のいまの状態で 1 つだけ出す（2026-12-20 の決定）
    const menuFor = async (i) => {
      await p.keyboard.press('Escape');
      await p.mouse.click(5, 5);
      const a = p.locator('article').nth(i);
      // 通知（画面の下）に隠れないよう、投稿を画面の上に出してから
      await a.evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await p.waitForTimeout(100);
      await a.hover();
      await a.locator(':scope > .sf-menu-btn').click();
      await p.waitForSelector('.sf-menu');
      return p.$$eval('.sf-menu [role="menuitem"], .sf-menu button', (ns) => ns.map((n) => n.textContent.trim()).filter((t) => t.includes('@')));
    };
    // 自分で外した人: 「外すのをやめる」だけ
    assert.deepEqual(await menuFor(0), ['@friend_ff を外すのをやめる']);
    // FF14 勢ではない人: 「FF14 勢に登録」だけ
    assert.deepEqual(await menuFor(2), ['@other_one を FF14 勢に登録']);
    // 自動判定（表示名の @ワールド名）で FF14 勢の人: 「FF14 勢から外す」だけ
    // 強さ 4 からは、自動で見つけた人の投稿もまるごと隠れる。「表示する」で見てから、メニューを見る
    assert.equal((await actions())[3], 'hide');
    await p.locator('article').nth(3).locator('.sf-ph button:has-text("表示する")').click();
    assert.deepEqual(await menuFor(3), ['@hikaru_t を FF14 勢から外す']);
    await p.click('.sf-menu >> text=@hikaru_t を FF14 勢から外す');
    await p.waitForSelector('.sf-toast >> text=FF14 勢から外しました');
    assert.deepEqual(await menuFor(3), ['@hikaru_t を外すのをやめる']);
    // FF14 勢に登録した人: 「登録を取り消す」だけ
    await p.click('.sf-menu >> text=@hikaru_t を外すのをやめる');
    await p.keyboard.press('Escape');
    assert.deepEqual(await menuFor(2), ['@other_one を FF14 勢に登録']);
    await p.click('.sf-menu >> text=@other_one を FF14 勢に登録');
    await p.waitForFunction(() => document.querySelectorAll('article')[2].dataset.sfAction === 'hide');
    // 隠れたので「表示する」で見てから、メニューを見る
    await p.locator('article').nth(2).locator('.sf-ph button:has-text("表示する")').click();
    assert.deepEqual(await menuFor(2), ['@other_one の登録を取り消す']);
    await p.keyboard.press('Escape');
    // 設定ページにも出る
    await o.reload();
    await o.waitForFunction(() => /@friend_ff/.test(document.getElementById('excludes').textContent));
    // みんなの登録に「FF14 勢ではない」を送っている
    await p.waitForTimeout(500);
    assert.ok(reports.some((r) => r.kind === 'author' && r.value === 'friend_ff' && r.action === 'wrong'), JSON.stringify(reports));
    console.log('OK: FF14 勢から外す人（設定ページの別の欄・移る・傘のメニューで外す・語では隠す・みんなの登録に知らせる）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
