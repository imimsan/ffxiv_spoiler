// 語の登録ページ（仕様 2.22）の 4 つの状態と、登録までの流れを確かめる（サーバーなしで動く）。
//   - 拡張機能なし → 「拡張機能が見つかりません」
//   - スマホ → 「パソコンの Chrome か Edge で」
//   - 拡張機能は入っているが ID が合わない（ストアの ID が決まる前）→ 「つながりません」と、ほかの登録のしかた
//   - ポップアップから開いたとき（#ext=<ID>）→ つながる → クリアの確認 → 下見 → 登録 → 自分の語
// 画面写真は SHOTS=<フォルダ> を付けたときだけ保存する。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');
const { launch, serveSite } = require('./harness.js');

const SITE = 'http://localhost:8788';
const SHOTS = process.env.SHOTS;
async function snap(page, name, full = true) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SHOTS, name), fullPage: full });
}
const visibleState = (p) =>
  p.evaluate(() => [...document.querySelectorAll('[id^="st-"]')].filter((e) => !e.classList.contains('hidden')).map((e) => e.id));

(async () => {
  // 1. 拡張機能なし・2. スマホ
  const b = await chromium.launch();
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    await ctx.route(`${SITE}/**`, serveSite('REPLACE_WITH_EXTENSION_ID'));
    await ctx.route('https://ffxiv-spoiler-api.spoiler-umbrella.workers.dev/**', (r) => r.fulfill({ status: 503, body: '' }));
    const p = await ctx.newPage();
    await p.goto(`${SITE}/register.html`);
    await p.waitForSelector('#st-missing:not(.hidden)');
    assert.deepEqual(await visibleState(p), ['st-missing']);
    assert.ok(await p.isVisible('#st-missing .store-wait'), 'ストア公開前は「準備中」と出す');
    assert.ok(!(await p.isVisible('#st-missing a.store-ready')), 'ストア公開前は「入れる」ボタンを出さない');
    await snap(p, 'register-missing.png');

    const phone = await b.newContext({ ...devices['iPhone 13'] });
    await phone.route(`${SITE}/**`, serveSite('REPLACE_WITH_EXTENSION_ID'));
    await phone.route('https://ffxiv-spoiler-api.spoiler-umbrella.workers.dev/**', (r) => r.fulfill({ status: 503, body: '' }));
    const sp = await phone.newPage();
    await sp.goto(`${SITE}/register.html`);
    await sp.waitForSelector('#st-unsupported:not(.hidden)');
    await snap(sp, 'register-phone.png');
  } finally {
    await b.close();
  }

  // 3・4. 拡張機能あり
  // サーバーのまね: 報告だけを受け取り、「ヴァルドの真実」は人数がそろって配られたことにする
  const u = await launch({
    api: (r) => {
      if (!r.request().url().includes('/v1/report')) return r.fulfill({ status: 503, body: '' });
      const out = (JSON.parse(r.request().postData() || '{}').value || '').startsWith('ヴァルド') && !/城/.test(r.request().postData());
      return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, reporters: out ? 2 : 1, published: out }) });
    },
  });
  try {
    // ストアの ID が決まる前と同じ状態にする（config.js の ID は仮のまま）
    await u.ctx.unroute(`${SITE}/**`);
    await u.ctx.route(`${SITE}/**`, serveSite('REPLACE_WITH_EXTENSION_ID'));
    const p = await u.ctx.newPage();
    await p.setViewportSize({ width: 1280, height: 900 });
    await p.goto(`${SITE}/register.html`);
    await p.waitForSelector('#st-blocked:not(.hidden)');
    assert.match(await p.textContent('#st-blocked'), /ネタバレ語を登録する/);
    await snap(p, 'register-blocked.png');

    // ポップアップの「登録ページ」が開くリンク（タブは開かず、開こうとした URL だけを見る）
    const popup = await u.ctx.newPage();
    await popup.goto(`chrome-extension://${u.extId}/src/popup/popup.html`);
    await popup.evaluate(() => {
      chrome.tabs.create = (o) => (window.__opened = o.url);
    });
    await popup.click('#open-site2');
    const openedUrl = await popup.evaluate(() => window.__opened);
    assert.equal(openedUrl, `https://ffxiv-spoiler.pages.dev/register.html#ext=${u.extId}`, 'ポップアップは登録ページを ID つきで開く');
    await popup.close();

    await p.goto(`${SITE}/register.html#ext=${u.extId}`);
    await p.waitForSelector('#st-confirm:not(.hidden)');
    assert.equal(new URL(p.url()).hash, '', 'ID はアドレス欄から消す');
    assert.equal(await p.getAttribute('#steps li.now', 'data-step'), '2');
    await snap(p, 'register-confirm.png');
    assert.ok(await p.isDisabled('#go'));
    await p.check('#cleared');
    // ほかのページへ行って「戻る」で開き直すと、ブラウザがチェックだけを元に戻す。ボタンも押せること
    await p.click('#st-confirm a:has-text("トップにもどる")');
    await p.waitForSelector('#rows', { state: 'attached' });
    await p.goBack();
    await p.waitForSelector('#st-confirm:not(.hidden)');
    assert.equal(await p.isChecked('#cleared'), await p.isEnabled('#go'), 'チェックとボタンが食いちがわない');
    await p.check('#cleared');
    await p.click('#go');
    await p.waitForSelector('#st-form:not(.hidden)');

    // 下見: 短い行・重複ははじく。ボタンに件数を出す
    await p.fill('#words', 'ヴァルドの真実\nああ\nヴァルドの真実\nｳﾞｧﾙﾄﾞ城');
    const pv = await p.$$eval('#preview li', (lis) => lis.map((l) => [l.className, l.querySelector('.pv-note').textContent]));
    assert.deepEqual(pv, [['ok', 'OK'], ['ng', '3 文字以上に'], ['ng', '同じ語が上にあります'], ['ok', 'OK']]);
    assert.equal(await p.textContent('#submit'), '2 語を登録する');
    await snap(p, 'register-form.png');
    await p.press('#words', 'Control+Enter');
    await p.waitForSelector('#results li');
    const results = await p.$$eval('#results li', (lis) => lis.map((l) => l.textContent));
    assert.equal(results.length, 2);
    assert.match(results[0], /ヴァルドの真実」を登録しました（報告 2 件・みんなに配布中）/);
    await p.waitForFunction(() => document.getElementById('mine-count').textContent === '2');
    // 右の一覧も、同じ状態を言う（拡張機能の手元のリストは、次に取りに行くまで古い）
    assert.deepEqual((await p.$$eval('#mine .state', (ss) => ss.map((s) => s.textContent))).sort(), ['みんなに配布中', '確認待ち'].sort());
    assert.equal(await p.inputValue('#words'), 'ああ', '短くて送らなかった行は残る（登録した語の重複行は消える）');
    // 登録済みの語は下見で「登録済み」
    await p.fill('#words', 'ヴァルドの真実');
    assert.equal(await p.textContent('#preview li .pv-note'), '登録済み');
    assert.ok(await p.isDisabled('#submit'));
    await p.fill('#words', '');
    await snap(p, 'register-done.png');

    // 取り消し
    await p.click('#mine li:first-child button');
    await p.waitForFunction(() => document.getElementById('mine-count').textContent === '1');
    assert.equal(await p.locator('#results li').count(), 1, '取り消した語の「登録しました」は残さない');
    assert.ok(await p.evaluate(() => document.activeElement.closest('#mine')), 'キーボードで続けて取り消せるように、次の語へ移る');

    // ふだんの投稿にもよく出る言葉は、このパソコンだけ。「みんなにも登録する」を押すと、みんなにも送る
    await p.fill('#words', 'おめでとう');
    await p.click('#submit');
    await p.waitForFunction(() => /このパソコンだけで使います/.test(document.getElementById('results').textContent));
    const stateOf = () => p.$$eval('#mine li', (lis) => lis.filter((l) => l.querySelector('b').textContent === 'おめでとう').map((l) => l.querySelector('.state').textContent));
    await p.waitForFunction(() => document.getElementById('mine-count').textContent === '2');
    assert.deepEqual(await stateOf(), ['このパソコンだけ']);
    await snap(p, 'register-common.png');
    await p.getByRole('button', { name: 'みんなにも登録する' }).focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => !/このパソコンだけで使います/.test(document.getElementById('results').textContent));
    assert.match(await p.textContent('#results li'), /「おめでとう」を登録しました。開発者が確かめてから、みんなに配ります/);
    assert.equal(await p.locator('#results button').count(), 0, '送ったあとは、もう聞かない');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'words', '押したボタンが消えても、キーボードの場所を失わない');
    await p.waitForFunction(() => ![...document.querySelectorAll('#mine .state')].some((s) => s.textContent === 'このパソコンだけ'));
    await p.click('#mine li:first-child button');
    await p.waitForFunction(() => document.getElementById('mine-count').textContent === '1');
    // 拡張機能に届かないときは、一覧を消さずに、取り消せなかったと伝える
    await p.evaluate(() => {
      const call = SF_EXT.call;
      SF_EXT.call = async () => ((SF_EXT.call = call), null);
    });
    await p.click('#mine li:first-child button');
    await p.waitForFunction(() => /取り消せませんでした/.test(document.getElementById('results').textContent));
    assert.equal(await p.locator('#mine li button').count(), 1);

    // 次からは確認を省き、#ext なしでもつながる（覚えた ID を使う）
    await p.goto(`${SITE}/register.html`);
    await p.waitForSelector('#st-form:not(.hidden)');
    await p.waitForFunction(() => document.getElementById('mine-count').textContent === '1');
    // 開いたまま、ほかの画面で取り消した語は、戻ってきたときに一覧から消え、もう一度登録できる
    const [word] = await p.$$eval('#mine li b', (bs) => bs.map((b) => b.textContent));
    await u.sw.evaluate((value) => removeMyWord(value, 'spoiler'), word);
    await p.fill('#words', word);
    assert.equal(await p.textContent('#preview li .pv-note'), '登録済み');
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await p.waitForFunction(() => document.getElementById('mine-count').textContent === '0');
    assert.equal(await p.textContent('#preview li .pv-note'), 'OK');
    assert.ok(await p.isEnabled('#submit'));
    // ポップアップで登録した・取り消したときは、ページは隠れない。入力欄に戻ったときに合わせる
    await u.sw.evaluate((value) => addWord(value, 'spoiler'), word);
    await p.focus('#submit');
    await p.focus('#words');
    await p.waitForFunction(() => document.getElementById('mine-count').textContent === '1');
    assert.equal(await p.textContent('#preview li .pv-note'), '登録済み');

    // トップの帯も覚えた ID でつながる
    await p.goto(`${SITE}/`);
    await p.waitForSelector('#connected:not(.hidden)');
    console.log('OK: 登録ページの 4 つの状態、ポップアップからのリンク、下見、登録と取り消し、ありふれた言葉を「みんなにも登録する」');
  } finally {
    await u.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
