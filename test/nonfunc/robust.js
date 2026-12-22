// 非機能: 壊れにくさ。サーバー・保存データ・X の画面がおかしいときでも、エラーを出さずに動き続けること。
//   1. サーバーが 503: 登録は手元に取っておき、直ったら送り直す
//   2. サーバーが答えない: 時間切れで諦め、次の同期は動く（同期が止まったままにならない）
//   3. サーバーが壊れた中身を返す: 手元のリストを壊さない
//   4. 保存データが壊れている: ポップアップ・設定・X の判定が動く
//   5. X の部品が見つからない: エラーを出さない
// 本番には送らない（すべて差し替え）。
//   node test/nonfunc/robust.js
const assert = require('node:assert/strict');
const { launch } = require('../e2e/harness.js');

const errors = [];
const watch = (page, label) => {
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) errors.push(`${label}: ${m.text()}`);
  });
};

(async () => {
  let mode = '503';
  const seen = [];
  const h = await launch({
    api: async (route) => {
      const url = route.request().url();
      seen.push([mode, new URL(url).pathname, route.request().postData() || '']);
      if (mode === '503') return route.fulfill({ status: 503, body: '' });
      if (mode === 'hang') return; // 返事をしない
      if (mode === 'garbage') return route.fulfill({ status: 200, contentType: 'application/json', body: '<html>oops' });
      // ok: それらしい返事
      const p = new URL(url).pathname;
      if (p === '/v1/version') return route.fulfill({ json: { list: 7, config: 0, checkSeconds: 60 } });
      if (p === '/v1/list') return route.fulfill({ json: { ok: true, version: 7, spoiler: [], related: [], authors: [], counts: { spoiler: 0, related: 0, authors: 0 } } });
      if (p === '/v1/report') return route.fulfill({ json: { ok: true, reporters: 1, published: false } });
      return route.fulfill({ json: { ok: true } });
    },
  });
  try {
    const ext = (f) => `chrome-extension://${h.extId}/src/${f}`;
    const pop = await h.ctx.newPage();
    watch(pop, 'ポップアップ');
    await pop.goto(ext('popup/popup.html'));

    // 1. 503 のあいだの登録は取っておき、直ったら送る
    const r = await pop.evaluate(() => chrome.runtime.sendMessage({ type: 'addWord', value: 'とりおきテスト', kind: 'spoiler' }));
    assert.equal(r.error, 'offline', '503 のときは手元に取っておく');
    mode = 'ok';
    await h.sw.evaluate(() => sync());
    assert.ok(seen.some(([m, p, b]) => m === 'ok' && p === '/v1/report' && b.includes('トリオキテスト')), '直ったら送り直す');
    console.log('○ 503 のあいだの登録を、直ったあとに送り直した');

    // 2. 返事がないとき、時間切れで次に進める
    mode = 'hang';
    const t0 = Date.now();
    await h.sw.evaluate(() => sync());
    const waited = Date.now() - t0;
    assert.ok(waited < 20000, `答えないサーバーを ${waited}ms 待った`);
    mode = 'ok';
    const n = seen.length;
    await h.sw.evaluate(() => sync());
    assert.ok(seen.length > n, '時間切れのあと、次の同期が動く');
    console.log(`○ 答えないサーバーは ${(waited / 1000).toFixed(1)} 秒で諦め、次の同期は動いた`);

    // 3. 壊れた中身
    const before = await h.sw.evaluate(async () => (await chrome.storage.local.get('shared')).shared);
    mode = 'garbage';
    await h.sw.evaluate(() => sync());
    const after = await h.sw.evaluate(async () => (await chrome.storage.local.get('shared')).shared);
    assert.deepEqual(after, before, '壊れた返事で手元のリストを変えない');
    console.log('○ 壊れた返事では、手元のリストを変えなかった');

    // 4. 保存データが壊れている
    mode = '503';
    await h.sw.evaluate(() =>
      chrome.storage.local.set({
        settings: 'こわれた',
        myWords: '!!!not-base64',
        ignoredWords: 12,
        manualAuthors: 'x',
        manualHidden: { a: 1 },
        shared: { version: 'x', spoiler: 'zz', related: null },
        remoteConfig: { version: 1, body: 'こわれた' },
        readLater: 'x',
        pending: 5,
        metrics: 'x',
      })
    );
    for (const f of ['popup/popup.html', 'options/options.html', 'welcome/welcome.html']) {
      const p = await h.ctx.newPage();
      watch(p, f);
      await p.goto(ext(f));
      await p.waitForTimeout(800);
      await p.close();
    }
    const x = await h.ctx.newPage();
    watch(x, 'X');
    await x.goto('https://x.com/home');
    await x.waitForTimeout(2000);
    const judged = await x.evaluate(() => document.querySelectorAll('article[data-sf-done]').length);
    assert.ok(judged > 0, '壊れた保存データでも判定する');
    console.log(`○ 壊れた保存データでも、画面は開き、X の投稿 ${judged} 件を判定した`);

    // 5. X の部品が見つからない（作りが変わったとき）
    h.setFixture({ theme: 'light', tweets: [] });
    await x.route('https://x.com/explore', (rt) => rt.fulfill({ contentType: 'text/html', body: '<html><body><main><div>作りの違うページ<article>本文</article></div></main></body></html>' }));
    await x.goto('https://x.com/explore');
    await x.waitForTimeout(1500);
    console.log('○ 部品が見つからないページでも動いた');
  } finally {
    await h.ctx.close();
  }
  if (errors.length) {
    console.error('エラー:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('OK: 壊れにくさ（エラー 0 件）');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
