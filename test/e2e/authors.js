// 人の登録: 「FF14 勢」（いつも隠す）と「隠さない人」（自分だけ）。
//   - 設定ページ: 2 つは別の欄。同じ人を反対の欄に入れると移る
//   - X の傘のメニュー: その人のいまの状態で、1 つだけ出す（2026-12-20 の決定）
//   - 「この人は隠さない」: その人の投稿がすぐ出る。ネタバレ語を含む投稿は隠したまま。ほかの人には何も送らない
//   - みんなのリストに FF14 勢として入っている人だけ、「FF14 をしていない人だと報告」（みんなに届く）を、別の一手として出す
//   - アーリーアクセスが始まったら、前に選んだ人の画像はもう一度隠す。選び直せば出る
// サーバーなしで動く（API の受け取りはここでまねる。本番には送らない）。
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const TWEETS = [
  { id: '501', handle: 'friend_ff', name: 'ともだち', text: '今日のごはん' },
  { id: '502', handle: 'friend_ff', name: 'ともだち', text: 'テストヒミツ のところで泣いた' },
  { id: '503', handle: 'other_one', name: 'ほか', text: '晴れ' },
  { id: '504', handle: 'hikaru_t', name: 'ひかる@Tiamat', text: '今日もがんばる' },
  { id: '505', handle: 'listed_ff', name: 'リストの人', text: '写真とった', media: '#c33, #611' },
];

(async () => {
  const reports = [];
  const h = await launch({
    api: (r) => {
      if (!r.request().url().includes('/v1/report')) return r.fulfill({ status: 503, body: '' }); // 語のリストと設定は、下で保存したものを使う
      reports.push(JSON.parse(r.request().postData() || '{}'));
      return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
    },
  });
  const sent = (handle) => reports.filter((r) => r.kind === 'author' && r.value === handle).map((r) => r.action);
  try {
    await h.setLevel(4);
    await h.sw.evaluate(async () => {
      await chrome.storage.local.set({
        myWords: SF.encode([{ v: SF.normalize('テストヒミツ'), raw: 'テストヒミツ', kind: 'spoiler', t: Date.now() }]),
        shared: { version: 1, spoiler: SF.encode([]), related: SF.encode([]), authors: SF.encode(['listed_ff']), posts: SF.encode([]) },
      });
    });

    // 設定ページ: 別々の欄。登録 → 反対の欄に入れると移る
    const o = await h.ctx.newPage();
    await o.goto(`chrome-extension://${h.extId}/src/options/options.html`);
    const has = (id, re) => o.waitForFunction(([id, re]) => new RegExp(re).test(document.getElementById(id).textContent), [id, re.source]);
    await o.fill('#author-handle', '@Friend_FF');
    await o.click('#author-form button[type=submit]');
    await has('authors', /@friend_ff/);
    assert.equal(await o.textContent('#author-count'), '1 人');
    assert.equal(await o.textContent('#trust-count'), '0 人');
    await o.fill('#trust-handle', 'friend_ff');
    await o.click('#trust-form button[type=submit]');
    await has('trusted', /@friend_ff/);
    assert.doesNotMatch(await o.textContent('#authors'), /friend_ff/, '反対の欄に入れたら、登録の欄から消える');
    await has('trust-msg', /@friend_ff を「隠さない人」に追加しました/); // 一覧が先に変わり、文はそのあとに出る
    assert.doesNotMatch(await o.textContent('#trusted'), /報告/, 'みんなのリストにいない人には、報告のボタンを出さない');
    await o.click('#trusted button:has-text("隠すように戻す")');
    await has('trust-count', /^0 人$/);

    // X: 手で FF14 勢に登録した人（どの強さでも隠れる）を、開いたあとの帯から「隠さない」
    await o.fill('#author-handle', 'friend_ff');
    await o.click('#author-form button[type=submit]');
    await has('author-count', /^1 人$/);
    h.setFixture({ theme: 'light', tweets: TWEETS });
    const p = await h.ctx.newPage();
    await p.goto('https://x.com/home');
    const actions = () => p.$$eval('article[data-sf-done]', (as) => as.map((a) => a.dataset.sfAction));
    const judged = () => p.waitForFunction((n) => document.querySelectorAll('article[data-sf-done]').length === n, TWEETS.length);
    const post = (i) => p.locator('article').nth(i);
    await judged();
    assert.deepEqual(await actions(), ['hide', 'hide', 'show', 'hide', 'hide']);
    await post(0).locator('.sf-ph button:has-text("表示する")').click();
    assert.equal((await post(0).locator('.sf-fix button').textContent()).trim(), 'この人は隠さない（自分だけ）');
    await post(0).locator('button:has-text("この人は隠さない")').click();
    await p.waitForSelector('.sf-toast >> text=@friend_ff は、もう隠しません');
    assert.deepEqual(await p.$$eval('.sf-toast button', (bs) => bs.map((b) => b.textContent)), ['取り消す']);
    await p.reload();
    await judged();
    assert.deepEqual((await actions()).slice(0, 3), ['show', 'hide', 'show'], 'その人の投稿は出る。ネタバレ語を含む投稿は隠したまま');

    // 傘のメニュー: その人のいまの状態で 1 つだけ
    const menuFor = async (i) => {
      await p.keyboard.press('Escape');
      await p.mouse.click(5, 5);
      // 通知（画面の下）に隠れないよう、投稿を画面の上に出してから
      await post(i).evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await p.waitForTimeout(100);
      await post(i).hover();
      await post(i).locator(':scope > .sf-menu-btn').click();
      await p.waitForSelector('.sf-menu');
      return p.$$eval('.sf-menu button', (ns) => ns.map((n) => n.textContent.trim()).filter((t) => t.includes('@')));
    };
    assert.deepEqual(await menuFor(0), ['@friend_ff も隠すように戻す']);
    assert.deepEqual(await menuFor(2), ['@other_one を FF14 勢に登録']);
    // 自動判定（表示名の @ワールド名）で FF14 勢の人: 「隠さない」だけ。強さ 4 ではまるごと隠れるので、「表示する」で見てから
    await post(3).locator('.sf-ph button:has-text("表示する")').click();
    assert.deepEqual(await menuFor(3), ['@hikaru_t は隠さない（自分だけ）']);
    await p.click('.sf-menu >> text=@hikaru_t は隠さない');
    await p.waitForSelector('.sf-toast >> text=@hikaru_t は、もう隠しません');
    assert.deepEqual(await menuFor(3), ['@hikaru_t も隠すように戻す']);
    await p.click('.sf-menu >> text=@hikaru_t も隠すように戻す');
    await p.waitForSelector('.sf-toast >> text=@hikaru_t も隠すように戻しました');
    // FF14 勢に登録した人: 「登録を取り消す」だけ
    assert.deepEqual(await menuFor(2), ['@other_one を FF14 勢に登録']);
    await p.click('.sf-menu >> text=@other_one を FF14 勢に登録');
    await p.waitForFunction(() => document.querySelectorAll('article')[2].dataset.sfAction === 'hide');
    await post(2).locator('.sf-ph button:has-text("表示する")').click();
    assert.deepEqual(await menuFor(2), ['@other_one の登録を取り消す']);
    await p.keyboard.press('Escape');

    // みんなのリストにいる人: 「隠さない」だけでは、だれにも知らせない。まちがいの報告は、通知の別のボタン
    await post(4).locator('.sf-ph button:has-text("表示する")').click();
    await post(4).locator('button:has-text("この人は隠さない")').click();
    await p.waitForSelector('.sf-toast >> text=@listed_ff は、もう隠しません');
    await p.waitForTimeout(400);
    assert.deepEqual(sent('listed_ff'), []);
    await p.click('.sf-toast button:has-text("FF14 をしていない人だと報告")');
    await p.waitForSelector('.sf-toast >> text=@listed_ff を報告しました');
    await has('trusted', /@listed_ffFF14 をしていない人と報告済み/); // 開いたままの設定ページにも、すぐ映る
    await p.click('.sf-toast button:has-text("取り消す")');
    await p.waitForSelector('.sf-toast >> text=報告を取り消しました');
    await p.waitForTimeout(400);
    assert.deepEqual(sent('listed_ff'), ['wrong', 'retract']);
    await has('trusted', /@listed_ffFF14 をしていない人だと報告/); // 設定ページからも報告できる
    // 「隠さない」を選んだだけの人については、何も送らない
    assert.deepEqual(sent('hikaru_t'), []);
    // 登録してから 8 秒のうちに「隠さない」に変えた人も、送らずに済む（混んだ機械で 8 秒を過ぎたら、送った登録を取り下げる。どちらでも、みんなのところには残らない）
    const friend = sent('friend_ff');
    assert.deepEqual(friend, friend.map((_, i) => (i % 2 ? 'retract' : 'add')));
    assert.equal(friend.length % 2, 0, '登録したままになっていない');

    // アーリーアクセスが始まった: 前に選んだ人の画像は、もう一度隠す（文は出す）。選び直せば出る
    await h.setLevel(3);
    await h.sw.evaluate(async () => {
      const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
      await chrome.storage.local.set({
        trustedAuthors: { friend_ff: Date.now() - 9 * 86400000, listed_ff: Date.now() - 9 * 86400000 },
        remoteConfig: { version: 't', body: { earlyAccessDate: day(-3), releaseDate: day(1), endDate: day(30) } },
      });
    });
    await p.reload();
    await judged();
    assert.deepEqual(await actions(), ['show', 'hide', 'hide', 'show', 'blurMedia']);
    assert.match(await post(4).locator('.sf-mcover').textContent(), /8\.0 が始まったので、また隠します/);
    await post(4).locator('.sf-mcover button:has-text("表示する")').click();
    await post(4).locator('button:has-text("この人は隠さない")').click();
    await p.waitForSelector('.sf-toast >> text=@listed_ff は、もう隠しません');
    await p.reload();
    await judged();
    assert.equal((await actions())[4], 'show', '始まってから選び直した人の画像は出す');
    console.log('OK: 人の登録（FF14 勢・隠さない人・報告は別のボタン・始まったら画像をもう一度隠す）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
