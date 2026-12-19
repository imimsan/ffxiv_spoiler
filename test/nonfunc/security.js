// 非機能: 安全。
//   1. 登録サイトに入れた語・サーバーから届いた値を、HTML として扱わない（XSS）
//   2. 許可していないサイトからは、拡張機能に話しかけられない
//   3. 拡張機能のコードに eval・new Function・外のスクリプトがない。innerHTML は決まった文字だけ
//   node test/nonfunc/security.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch, serveSite, API_GLOB } = require('../e2e/harness.js');

const ROOT = path.join(__dirname, '../..');
const EVIL = '<img src=x onerror="window.__xss=1">';

(async () => {
  // ---- 3. コードを読んで調べる ----
  const files = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
  walk(path.join(ROOT, 'extension'));
  // 決まった文字だけを入れている innerHTML（変数を入れていない）
  const ALLOWED_INNER = ["scale.innerHTML = '<span>ゆるめ</span><span>がっちり</span>';"];
  for (const f of files) {
    const rel = path.relative(ROOT, f);
    const src = fs.readFileSync(f, 'utf8');
    if (f.endsWith('.js')) {
      assert.ok(!/\beval\s*\(|new Function\s*\(|document\.write\s*\(/.test(src), `${rel}: eval などを使っている`);
      for (const line of src.split('\n').filter((l) => /innerHTML|outerHTML|insertAdjacentHTML/.test(l) && !l.trim().startsWith('//'))) {
        assert.ok(ALLOWED_INNER.includes(line.trim()), `${rel}: HTML を文字列で組み立てている: ${line.trim()}`);
      }
    }
    if (f.endsWith('.html')) {
      assert.ok(!/<script[^>]+src="https?:/i.test(src), `${rel}: 外のスクリプトを読んでいる`);
      assert.ok(!/<script>(?!\s*<\/script>)/i.test(src), `${rel}: インラインのスクリプトがある`);
    }
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/manifest.json'), 'utf8'));
  assert.ok(!manifest.content_security_policy, 'CSP を緩めていない（既定のまま）');
  assert.deepEqual(manifest.host_permissions, ['https://x.com/*', 'https://twitter.com/*'], 'ホスト権限は X だけ');
  console.log(`○ 拡張機能のファイル ${files.length} 個: eval・外のスクリプト・変数入りの innerHTML なし`);

  // ---- 1・2. 動かして調べる ----
  const h = await launch({
    api: (route) => {
      const p = new URL(route.request().url()).pathname;
      // サーバーが乗っ取られて、変な値を返してきたとき
      if (p === '/v1/entries')
        return route.fulfill({ json: { ok: true, entries: [{ id: 1, kind: EVIL, status: EVIL, reporters: EVIL, dev: false }], counts: { spoiler: EVIL, related: 1, pending: 1 }, addThreshold: EVIL } });
      if (p === '/v1/report') return route.fulfill({ json: { ok: true, reporters: EVIL, published: EVIL } });
      return route.fulfill({ status: 503, body: '' });
    },
  });
  try {
    const SITE = 'http://localhost:8788';
    // 登録ページ: 入れた語を下見・結果・自分の語に出す
    const reg = await h.ctx.newPage();
    await reg.goto(`${SITE}/register.html`);
    await reg.waitForSelector('#st-confirm:not(.hidden)');
    await reg.check('#cleared');
    await reg.click('#go');
    await reg.fill('#words', EVIL);
    await reg.click('#submit');
    await reg.waitForSelector('#results li');
    await reg.waitForTimeout(500);
    const r1 = await reg.evaluate(() => ({ xss: window.__xss, imgs: document.querySelectorAll('main img').length, text: document.getElementById('mine').textContent }));
    assert.equal(r1.xss, undefined, '登録ページで語が実行された');
    assert.equal(r1.imgs, 0, '登録ページに語の HTML が入った');
    assert.ok(r1.text.includes('<img'), '語は文字として出る');
    // トップ: サーバーの値を一覧に出す
    const top = await h.ctx.newPage();
    await top.goto(`${SITE}/`);
    await top.waitForTimeout(1200);
    assert.equal(await top.evaluate(() => window.__xss), undefined, 'トップでサーバーの値が実行された');
    assert.equal(await top.evaluate(() => document.querySelectorAll('#list img, #rows img').length), 0);
    // 拡張機能の設定ページ: 自分の語に出す
    const opt = await h.ctx.newPage();
    await opt.goto(`chrome-extension://${h.extId}/src/options/options.html`);
    await opt.waitForTimeout(600);
    assert.equal(await opt.evaluate(() => window.__xss), undefined, '設定ページで語が実行された');
    assert.equal(await opt.evaluate(() => document.querySelectorAll('#words img').length), 0);
    console.log('○ 入れた語・サーバーの値は、登録ページ・トップ・設定ページで文字として出た（実行されない）');

    // 2. 許可していないサイト
    await h.ctx.route('https://evil.example/**', (rt) => rt.fulfill({ contentType: 'text/html', body: '<p>evil</p>' }));
    const evil = await h.ctx.newPage();
    await evil.goto('https://evil.example/');
    const reach = await evil.evaluate(
      (id) =>
        new Promise((res) => {
          if (!window.chrome || !chrome.runtime || !chrome.runtime.sendMessage) return res('no-runtime');
          try {
            chrome.runtime.sendMessage(id, { type: 'listMyWords' }, (r) => res(chrome.runtime.lastError ? 'error' : JSON.stringify(r)));
          } catch (e) {
            res('throw');
          }
        }),
      h.extId
    );
    assert.ok(['no-runtime', 'error', 'throw'].includes(reach), `許可していないサイトから話しかけられた: ${reach}`);
    // 許可したサイトでも、知らない種類の頼みは断る
    const odd = await reg.evaluate(
      (id) => new Promise((res) => chrome.runtime.sendMessage(id, { type: 'resetAll' }, (r) => res(r))),
      h.extId
    );
    assert.ok(!odd || odd.ok === false, '登録サイトから「すべて消す」ができてしまう');
    console.log('○ 許可していないサイトは話しかけられず、登録サイトからも語の登録以外はできない');
  } finally {
    await h.ctx.close();
  }
  console.log('OK: 安全');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
