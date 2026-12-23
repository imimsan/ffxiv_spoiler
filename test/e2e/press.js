// 押し間違い・キーボード・X の作り直しでも、隠した画像が見えてしまわないこと。押せるはずのものが押せること。
// 投稿の作りは、本物に近い重なり方（切り抜いた画像・並んだ画像・リンクのカード）の xmock.js を使う
//   - 切り抜いた画像（X は負の余白で枠より大きく置く）でも、案内とボタンが枠の中に収まる
//   - 画像の色が 1 画素も出ない。案内だけが外れた瞬間も、枠は空にならず、画像は見えない
//   - カバーの上の文字を、投稿の文として読まない（読むと「FF14…」に当たって、投稿ごと隠れる）
//   - ダブルクリック・Enter の押しっぱなしで開いたままにならない。X の投稿を開く操作にもならない
//   - 画像を押しただけでは開かず、続けて Space を押しても開かない
//   - リンクのカードは、画像のところだけ止め、題名は押せる
//   - X が画像を作り直しても、カバーのボタンが戻る
//   - メニューをキーボードで選んだあと、フォーカスがページの先頭に戻らない
//   - 見えている投稿にあとから足された画像も、判定するまで描かない
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');
const X = require('./xmock.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (id, handle, text, m, q) => ({ id: String(id), handle, name: '名前' + String(id).slice(-2), text, m, q });
const PHOTO = { kind: 'photo' };
const CROP = { kind: 'photo', ratio: 75, crop: { t: -4, b: -150 } }; // 縦長の画像を、上の方だけ見せる

(async () => {
  const h = await launch();
  let html = '';
  try {
    await h.ctx.route('https://x.com/**', (r) => (r.request().resourceType() === 'document' ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }) : r.fulfill({ status: 204, body: '' })));
    await h.sw.evaluate(() => chrome.storage.local.set({ introSeen: 1 }));
    await h.sw.evaluate(() => setAuthor('kumo_player', true).then(() => setAuthor('kumo_player', null)));
    const open = async (tweets, { level = 5, width = 1280, height = 1000 } = {}) => {
      await h.setLevel(level);
      html = X.page({ theme: 'light', tweets });
      const p = await h.ctx.newPage();
      p.errors = [];
      p.on('pageerror', (e) => p.errors.push(String(e)));
      await p.setViewportSize({ width, height });
      await p.goto('https://x.com/home');
      await p.waitForFunction(() => [...document.querySelectorAll('article')].every((a) => a.dataset.sfDone));
      await sleep(200);
      return p;
    };
    const action = (p, i = 0) => p.$$eval('article', (as, i) => as[i].dataset.sfAction, i);
    const clicks = (p) => p.evaluate(() => window.__clicks.splice(0));
    const btn = (p, name, i = 0) => p.locator('article').nth(i).locator('button', { hasText: name }).first();

    // 1. 切り抜いた画像・並んだ画像・動画・カード: 案内は見えている枠の中。画像の色は 1 画素も出ない
    {
      const tweets = [T(101, 'a1', '切り抜き', CROP), T(102, 'a2', '2 枚', { kind: 'photo', n: 2, crop: { l: -20, r: -20 } }), T(103, 'a3', '4 枚', { kind: 'photo', n: 4 }), T(104, 'a4', '動画', { kind: 'video' }), T(105, 'a5', 'カード', { kind: 'card-large' }), T(106, 'a6', '小さいカード', { kind: 'card-small' })];
      const p = await open(tweets, { height: 2600 });
      const rows = await p.$$eval('article', (as) =>
        as.map((a) => {
          const c = a.querySelector('.sf-mcover');
          if (!c) return { cover: false };
          const f = c.closest('.frame, .csm').getBoundingClientRect();
          const inside = [...c.querySelectorAll('.sf-ph-title, button')].filter((n) => n.getClientRects().length).every((n) => {
            const r = n.getBoundingClientRect();
            return r.left >= f.left - 1 && r.right <= f.right + 1 && r.top >= f.top - 1 && r.bottom <= f.bottom + 1 && n.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2));
          });
          return { cover: true, inside, covers: a.querySelectorAll('.sf-mcover').length };
        })
      );
      rows.forEach((r, i) => assert.deepEqual(r, { cover: true, inside: true, covers: 1 }, `${tweets[i].text}: 案内が枠の中にない`));
      const seen = async () => p.evaluate(async (b64) => {
        const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
        const cv = new OffscreenCanvas(img.width, img.height);
        const g = cv.getContext('2d');
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, img.width, img.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] > 120 && d[i + 2] < 220) n++;
        return n;
      }, (await p.screenshot()).toString('base64'));
      assert.equal(await seen(), 0, '隠した画像の色が見えている');
      // X の描き直しで案内だけが外れた瞬間。下の色（1 色）が枠を埋めたままで、画像は見えない
      const bare = await p.$$eval('article', (as) => {
        const probe = document.body.appendChild(Object.assign(document.createElement('i'), { style: 'color: var(--sf-base)' }));
        const base = getComputedStyle(probe).color;
        probe.remove();
        return as.map((a) => {
          a.querySelector('.sf-mcover').remove();
          const boxes = [...a.querySelectorAll('[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid$=".media"]')];
          return { some: boxes.length > 0, filled: boxes.every((m) => { const b = getComputedStyle(m, '::before'); return b.backgroundColor === base && b.visibility === 'visible' && b.width !== '0px'; }) };
        });
      });
      bare.forEach((r, i) => assert.deepEqual(r, { some: true, filled: true }, `${tweets[i].text}: 案内が外れたら、枠が空になる`));
      assert.equal(await seen(), 0, '案内が外れた瞬間に、隠した画像の色が見えている');
      assert.deepEqual(p.errors, []);
      await p.close();
    }

    // 2. カバーの文字を投稿の文として読まない: X がカードの中を描き直して判定し直しても、投稿ごと隠さない
    {
      const p = await open([T(201, 'kumo_player', 'きょうのごはん', { kind: 'card-large' })], { level: 5 });
      await h.sw.evaluate(() => chrome.storage.local.get('shared').then(({ shared }) => chrome.storage.local.set({ shared: Object.assign({}, shared, { version: 5, authors: SF.encode(['kumo_player']), spoiler: SF.encode([]), related: SF.encode(['ff14']), posts: SF.encode([]) }) })));
      await h.setLevel(3);
      await sleep(600);
      assert.equal(await action(p), 'blurMedia');
      await p.evaluate(() => document.querySelector('.ov').insertAdjacentHTML('beforeend', '<b>つづき</b>'));
      await sleep(400);
      assert.equal(await action(p), 'blurMedia', 'カバーの文字に当たって、投稿ごと隠れた');
      await h.sw.evaluate(() => chrome.storage.local.remove('shared'));
      await p.close();
    }

    // 3. ダブルクリック: 「5 秒だけ見る」は 5 秒のまま。「表示する」は X の投稿を開かない
    {
      const p = await open([T(301, 'c1', 'ひとつめ', PHOTO), T(302, 'c2', 'ふたつめ', PHOTO)]);
      const at = async (l) => {
        const b = await l.boundingBox();
        return [b.x + b.width / 2, b.y + b.height / 2];
      };
      await p.mouse.dblclick(...(await at(btn(p, '5 秒だけ見る'))));
      await sleep(700);
      assert.ok(await btn(p, 'いま隠す').count(), 'ダブルクリックで、開いたままになった');
      await p.mouse.dblclick(...(await at(btn(p, '表示する', 1))));
      await sleep(700);
      assert.equal(await action(p, 1), 'show');
      assert.deepEqual(await clicks(p), [], 'X の投稿が開いた');
      await p.close();
    }

    // 4. 画像を押しただけでは開かない。続けて Space を押しても、画面が下へ送られるだけ
    {
      const p = await open([T(401, 'd1', 'ひとつめ', PHOTO), ...Array.from({ length: 8 }, (_, i) => T(410 + i, 'd2', 'つぎ', PHOTO))]);
      const b = await p.locator('.sf-mcover').first().boundingBox();
      await p.mouse.click(b.x + 20, b.y + 20);
      await p.keyboard.press('Space');
      await sleep(500);
      assert.equal(await action(p), 'blurMedia', 'Space で開いた');
      assert.deepEqual(await clicks(p), [], '拡大表示が開いた');
      await p.close();
    }

    // 5. キーボード: 画像のリンクで Enter を押しつづけても開かず、焦点はボタンに移る。離して押し直せば開く
    {
      const p = await open([T(501, 'e1', 'ひとつめ', PHOTO)]);
      await p.focus('a[href$="/photo/1"]');
      await p.keyboard.down('Enter');
      for (let i = 0; i < 5; i++) await p.keyboard.down('Enter');
      await p.keyboard.up('Enter');
      await sleep(150);
      assert.equal(await action(p), 'blurMedia', 'Enter の押しっぱなしで開いた');
      assert.equal(await p.evaluate(() => document.activeElement.textContent), '5 秒だけ見る');
      await p.keyboard.press('Enter');
      await sleep(150);
      assert.equal(await action(p), 'show', '離して押せば開く');
      await p.close();
    }

    // 6. リンクのカード: 画像のところは止め、題名は押せる
    {
      const p = await open([T(601, 'f1', '小さいカード', { kind: 'card-small' })]);
      await p.locator('.csd .ct').click();
      assert.deepEqual(await clicks(p), ['link:https://t.co/abc'], '題名が押せない');
      const b = await p.locator('.csm').boundingBox();
      await p.mouse.click(b.x + 8, b.y + 8);
      assert.deepEqual(await clicks(p), [], '画像のところは止める');
      await p.close();
    }

    // 7. X が画像の要素を作り直した: カバーのボタンが戻り、画像は一度も見えない
    {
      const p = await open([T(701, 'g1', 'ひとつめ', PHOTO)]);
      await p.evaluate(() => {
        const m = document.querySelector('[data-testid="tweetPhoto"]');
        const n = m.cloneNode(true);
        n.querySelectorAll('.sf-mcover').forEach((x) => x.remove());
        delete n.dataset.sfHost;
        m.replaceWith(n);
      });
      await sleep(300);
      assert.equal(await p.locator('.sf-mcover').count(), 1, 'カバーのボタンが戻らない');
      await btn(p, '表示する').click();
      await sleep(100);
      assert.equal(await action(p), 'show');
      await p.close();
    }

    // 8. 傘のメニューをキーボードで選んだあと、フォーカスはその投稿に残る
    {
      const p = await open([T(801, 'h1', 'ひとつめ'), T(802, 'h2', 'ふたつめ')], { level: 3 });
      // 傘のボタンは、投稿にフォーカスが入ると現れる
      await p.locator('article').nth(1).focus();
      await p.locator('article').nth(1).locator('.sf-menu-btn').focus();
      await p.keyboard.press('Enter');
      await sleep(100);
      await p.locator('.sf-menu button', { hasText: 'ネタバレが見えた' }).focus();
      await p.keyboard.press('Enter');
      await sleep(700);
      assert.equal(await action(p, 1), 'hide');
      assert.equal(await p.evaluate(() => (document.activeElement.closest('article') || {}).dataset?.sfKey), '802', 'フォーカスがページの先頭に戻った');
      await p.close();
    }
    // 9. 判定が済んで見えている投稿に、X があとから画像を足した: 遅いパソコン（4 分の 1 の速さ）でも、1 コマも見えない
    {
      const p = await open(Array.from({ length: 30 }, (_, i) => T(901 + i, 'i' + i, '文字だけ' + i)));
      const cdp = await h.ctx.newCDPSession(p);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const bad = await p.evaluate(
        (media) =>
          new Promise((done) => {
            const shown = () =>
              [...document.querySelectorAll('article')].filter((a) => {
                const m = a.querySelector('[data-testid="tweetPhoto"]');
                const r = a.getBoundingClientRect();
                return m && r.bottom > 0 && r.top < innerHeight && getComputedStyle(a).visibility !== 'hidden' && a.dataset.sfAction !== 'blurMedia';
              }).length;
            // 1 コマ描くたびに（rAF のあとの message で）数える
            const frames = [];
            const tick = () =>
              requestAnimationFrame(() => {
                const c = new MessageChannel();
                c.port1.onmessage = () => (frames.push(shown()), frames.length < 25 ? tick() : done(frames.filter(Boolean).length));
                c.port2.postMessage(0);
              });
            requestAnimationFrame(() => {
              document.querySelectorAll('article .acw').forEach((n) => n.insertAdjacentHTML('beforebegin', `<div class="md">${media}</div>`));
              tick();
            });
          }),
        X.mediaHtml(T(999, 'z', '', PHOTO))
      );
      assert.equal(bad, 0, `あとから足された画像が ${bad} コマ見えていた`);
      await sleep(800);
      assert.equal(await p.$$eval('article', (as) => as.filter((a) => a.dataset.sfAction === 'blurMedia' && getComputedStyle(a).visibility !== 'hidden').length), 30, '判定のあとは、全部描かれる');
      await p.close();
    }
    console.log('OK: 押し間違い（ダブルクリック・画像を押す・Enter の押しっぱなし）・切り抜いた画像・カード・X の作り直し・メニューのあとのフォーカス');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
