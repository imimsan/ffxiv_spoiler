// 非機能: 壊れたときに安全側に倒れること（仕様 2.23）。
//   判定の途中で思わぬエラーが出た投稿は「隠す」にし、「表示する」で見られる。ほかの投稿の判定は止まらない。
//   拡張機能の中（content script の世界）で判定をわざと失敗させて確かめる（本物のコードは変えない）。
// 本番には送らない（API はすべて 503）。
//   node test/nonfunc/failsafe.js
const assert = require('node:assert/strict');
const { launch } = require('../e2e/harness.js');

(async () => {
  const h = await launch();
  try {
    await h.setLevel(3);
    const x = await h.ctx.newPage();
    const cdp = await h.ctx.newCDPSession(x);
    const worlds = [];
    cdp.on('Runtime.executionContextCreated', (e) => worlds.push(e.context));
    await cdp.send('Runtime.enable');
    const errors = [];
    x.on('pageerror', (e) => errors.push(e.message));
    await x.goto('https://x.com/home');
    await x.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length > 0);
    const before = await x.$$eval('article', (a) => a.length);
    const world = worlds.find((c) => c.auxData && c.auxData.type === 'isolated' && c.origin.startsWith('chrome-extension://'));
    assert.ok(world, '拡張機能の世界が見つかる');

    // 判定をわざと失敗させる（このあとに来た投稿だけ）
    await cdp.send('Runtime.evaluate', {
      contextId: world.id,
      expression: 'globalThis.__realJudge = SF.judge; SF.judge = () => { throw new Error("試験のための失敗"); }; true',
    });
    // 新しい投稿を 3 件足す（既存の投稿を写し、拡張機能の印を外す）
    await x.evaluate(() => {
      const src = document.querySelector('article').closest('[data-testid="cellInnerDiv"]');
      for (let i = 0; i < 3; i++) {
        const c = src.cloneNode(true);
        const a = c.querySelector('article');
        for (const k of Object.keys(a.dataset)) if (k.startsWith('sf')) delete a.dataset[k];
        a.querySelectorAll(':scope > [class^="sf-"]').forEach((n) => n.remove());
        a.querySelector('a[href*="/status/"]').href = `/someone/status/${990000 + i}`;
        a.querySelector('[data-testid="tweetText"]').textContent = `新しい投稿 ${i}`;
        a.classList.add('added');
        document.getElementById('tl').appendChild(c);
      }
    });
    await x.waitForFunction(() => [...document.querySelectorAll('article.added')].every((a) => a.dataset.sfDone));
    const added = await x.$$eval('article.added', (as) => as.map((a) => ({ action: a.dataset.sfAction, text: (a.querySelector('.sf-ph') || {}).textContent || '' })));
    console.log('失敗させた投稿:', added.map((a) => a.action).join(', '));
    for (const a of added) {
      assert.equal(a.action, 'hide', '判定に失敗した投稿は隠す');
      assert.match(a.text, /うまく確かめられませんでした/);
    }
    // 「表示する」で見られる
    await x.click('article.added .sf-ph button');
    assert.equal(await x.$eval('article.added', (a) => a.dataset.sfAction), 'show');
    assert.ok(await x.isVisible('article.added [data-testid="tweetText"]'));

    // 判定を元に戻すと、ほかの投稿はふつうに判定される（止まっていない）
    await cdp.send('Runtime.evaluate', { contextId: world.id, expression: 'SF.judge = globalThis.__realJudge; true' });
    await x.evaluate(() => {
      const src = document.querySelector('article:not(.added)').closest('[data-testid="cellInnerDiv"]');
      const c = src.cloneNode(true);
      const a = c.querySelector('article');
      for (const k of Object.keys(a.dataset)) if (k.startsWith('sf')) delete a.dataset[k];
      a.querySelectorAll(':scope > [class^="sf-"]').forEach((n) => n.remove());
      a.querySelector('a[href*="/status/"]').href = '/someone/status/995000';
      a.querySelector('[data-testid="tweetText"]').textContent = '今日のお昼はオムライス';
      a.classList.add('after');
      document.getElementById('tl').appendChild(c);
    });
    await x.waitForFunction(() => document.querySelector('article.after').dataset.sfDone);
    assert.equal(await x.$eval('article.after', (a) => a.dataset.sfAction), 'show', '元に戻せば、ふつうに判定する');
    assert.equal(await x.$$eval('article', (a) => a.length), before + 4);
    assert.deepEqual(errors, [], 'ページにエラーを出さない');
    console.log('OK: 壊れたときに安全側に倒れる（判定できない投稿は隠し、ほかは止まらない）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
