// 仕様 2.21 の便利機能を本物の拡張機能で確かめる（サーバーなしで動く）:
//   ホームを「フォロー中」で開く、おすすめユーザーの枠を隠す、配慮タグの投稿を隠す、
//   投稿前のネタバレ警告、クリアしたら読むリスト、ポップアップの日数表示
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');
const { DEFAULT_TWEETS } = require('./fixture.js');

(async () => {
  const u = await launch();
  try {
    const word = await u.sw.evaluate(() => SF.decode(SF.INITIAL_LISTS.spoiler, [])[0]);
    assert.ok(word, '初期リストに確定語がある');
    u.setFixture({
      theme: 'light',
      extras: true,
      tweets: DEFAULT_TWEETS.slice(0, 2).concat([{ id: '777', handle: 'kind_writer', name: 'やさしい人', text: '今夜の感想まとめ #ネタバレ注意' }]),
    });
    await u.setLevel(1);
    const p = await u.ctx.newPage();
    await p.goto('https://x.com/home');
    await p.waitForTimeout(2500);

    const s = await p.evaluate(() => ({
      following: document.querySelectorAll('[role=tab]')[1].getAttribute('aria-selected'),
      recoCell: getComputedStyle(document.getElementById('reco-cell')).display,
      recoSide: getComputedStyle(document.getElementById('reco-side')).display,
      care: document.querySelector('[data-testid="cellInnerDiv"]:nth-child(3) article').dataset.sfAction,
      careReason: (document.querySelector('[data-sf-action="hide"] .sf-ph-reason') || {}).textContent,
    }));
    console.log('フォロー中:', s.following, '/ おすすめ枠:', s.recoCell, s.recoSide, '/ 配慮タグ:', s.care, s.careReason);
    assert.equal(s.following, 'true');
    assert.equal(s.recoCell, 'none');
    assert.equal(s.recoSide, 'none');
    assert.equal(s.care, 'hide');
    assert.equal(s.careReason, 'ネタバレの断り書きがあります');

    // 自分で「おすすめ」に戻したら、そのページでは切り替え直さない
    await p.click('[role=tab] >> nth=0');
    await p.waitForTimeout(800);
    assert.equal(await p.getAttribute('[role=tab] >> nth=0', 'aria-selected'), 'true');
    // 投稿や写真を開いて戻っても（X では、ホームに来たのと同じことになる）、選んだタブのまま
    for (const path of ['/neko_gohan/status/101/photo/1', '/home']) {
      await p.evaluate((to) => {
        history.pushState({}, '', to);
        document.body.append(document.createElement('i'));
      }, path);
      await p.waitForTimeout(1300);
    }
    assert.equal(await p.getAttribute('[role=tab] >> nth=0', 'aria-selected'), 'true', '戻ってきても、選んだタブのまま');

    // 投稿前の警告
    const box = '[data-testid="tweetTextarea_0"]';
    await p.click(box);
    await p.keyboard.type(`クリアした！${word}がよかった`);
    await p.waitForSelector('.sf-compose', { timeout: 3000 });
    const notice = await p.textContent('.sf-compose .sf-ph-title');
    assert.ok(!notice.includes(word), '注意に語そのものは出さない');
    await p.click('.sf-compose .sf-primary');
    await p.waitForTimeout(600);
    const text = await p.textContent(box);
    console.log('警告:', notice, '→', text.replace(word, '●●●')); // 本物の語なので、記録には出さない
    assert.match(text, /#ネタバレ注意$/);
    assert.equal(await p.$('.sf-compose'), null, 'タグを付けたら消える');
    // 送ると、X は入力欄を空にする（文字を打ったときの合図は出ない）。案内も「このままでいい」も、次の投稿に持ち越さない
    const sent = () => p.evaluate((q) => (document.querySelector(q).textContent = ''), box);
    const typed = async () => {
      await p.click(box);
      await p.keyboard.type(word);
      await p.waitForSelector('.sf-compose', { timeout: 3000 });
    };
    await sent();
    await typed();
    await sent();
    await p.waitForSelector('.sf-compose', { state: 'detached', timeout: 1000 });
    await typed();
    await p.click('.sf-compose button:has-text("このままでいい")');
    assert.ok(await p.$eval(box, (n) => n === document.activeElement), '続けて書ける（焦点がページに落ちると、打った字が X のショートカットになる）');
    await p.keyboard.type(' つづき');
    await p.waitForTimeout(600);
    assert.ok((await p.textContent(box)).endsWith('つづき'));
    assert.equal(await p.$('.sf-compose'), null, '同じ語では、もう聞かない');
    await sent();
    await typed();

    // クリアしたら読む: 隠した投稿が控えられ、「クリアした」にすると一覧で開ける（傘を閉じただけでは開けない）
    await p.waitForTimeout(1500);
    const st = await u.storage();
    assert.ok((st.readLater || []).some((x) => x.id === '777' && x.h === 'kind_writer' && x.r === 'care'));
    const opt = await u.ctx.newPage();
    await opt.goto(`chrome-extension://${u.extId}/src/options/options.html#sec-later`);
    await opt.waitForTimeout(800);
    assert.equal(await opt.$$eval('#later a', (a) => a.length), 0, 'クリアするまでは開けない');
    await u.setLevel(0);
    await opt.reload();
    await opt.waitForTimeout(800);
    assert.equal(await opt.$$eval('#later a', (a) => a.length), 0, '傘を閉じただけでは開けない');
    await u.sw.evaluate(async () => {
      const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({
        remoteConfig: { version: 't', body: { earlyAccessDate: day(-10), releaseDate: day(-6), endDate: day(22) } },
        settings: Object.assign({}, settings, { clearedAt: Date.now() }),
      });
    });
    await opt.reload();
    await opt.waitForTimeout(800);
    const links = await opt.$$eval('#later a', (a) => a.map((x) => x.href));
    console.log('あとで読む:', links);
    assert.ok(links.includes('https://x.com/kind_writer/status/777'));

    // ポップアップ: 日数表示とあとで読む
    const pop = await u.ctx.newPage();
    await pop.goto(`chrome-extension://${u.extId}/src/popup/popup.html`);
    await pop.waitForTimeout(800);
    const days = await pop.textContent('#days');
    const later = await pop.textContent('#later-box p');
    console.log('ポップアップ:', days, '/', later);
    assert.match(days, /発売から 7 日目/);
    assert.match(later, /^\d+件の隠した投稿$/);
    console.log('OK: 便利機能 6 つ（仕様 2.21）を確認しました');
  } finally {
    await u.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
