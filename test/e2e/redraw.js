// X が投稿の中を作り直しても、隠した中身が出てこないことを確かめる。
// X（React）は、こちらが付けたカバーや目印のことを知らないので、描き直すたびに一緒に消えることがある。
//   - 本文の列・画像・投稿の中身ぜんぶが作り直されても、カバーとボタンが戻り、本文も画像も見えない
//   - こちらが触るたびに作り直すページでも、画面が固まらない（付け直しは 2 秒に 5 回まで。あとは、まるごと消したまま）
//   - html の class を書き直されても、守りが外れない。書き合いになっても、画面が固まらない
//   - ID が読めない投稿（広告など）でも、「ネタバレが見えた」でこの画面から隠れる
//   - 拡張機能を無効にしたら、開いたままの画面で「守れていない」と伝える（黙って守っているふりをしない）
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const TWEETS = [
  { id: '101', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライスにしました。' },
  { id: '102', handle: 'mog_a', name: 'もぐ', text: 'ヴァルドのところで泣いた', media: '#3a6ea5, #c0d6df', quote: { id: '777', handle: 'q_user', name: '引用の人', text: '引用された投稿の本文です' } },
  { id: '103', handle: 'gil_master', name: 'ギル@Tiamat', text: '朝の空がきれいだった', media: '#ffb703, #fb8500' },
  { id: '104', handle: 'mog_b', name: 'もぐ二', text: 'ヴァルドの話その2', media: '#3a6ea5, #c0d6df' },
];

// 投稿の中の見え方。文字や画像は「描かれているか」で見る（要素があるかどうかではなく）
const LOOK = (id) => {
  const a = [...document.querySelectorAll('article[data-sf-key]')].find((x) => x.dataset.sfKey === id);
  const vis = (n) => {
    if (!n) return false;
    const r = n.getBoundingClientRect();
    return r.height > 0 && r.width > 0 && getComputedStyle(n).visibility !== 'hidden';
  };
  const any = (q) => [...a.querySelectorAll(q)].some(vis);
  const media = a.querySelector('[data-testid="tweetPhoto"], [id$="-attachments"]');
  return {
    action: a.dataset.sfAction,
    text: any('[data-testid="tweetText"], [id$="-text"]'),
    photo: any('.photo-art'),
    quote: any('.quote'),
    cover: any('.sf-ph'),
    picCover: !!media && vis(media.querySelector('.sf-mcover')),
    bar: any('.sf-revealbar') || (!!a.nextElementSibling && a.nextElementSibling.matches('.sf-revealbar')),
  };
};
// X が、同じ中身のまま新しい要素に作り直す（こちらの目印もカバーも持たない）
const REMOUNT = ([id, selector]) => {
  const a = [...document.querySelectorAll('article[data-sf-key]')].find((x) => x.dataset.sfKey === id);
  const clean = (n) => {
    const c = n.cloneNode(true);
    for (const x of [c, ...c.querySelectorAll('*')]) for (const k of Object.keys(x.dataset || {})) if (/^sf[A-Z]/.test(k)) delete x.dataset[k];
    c.querySelectorAll('.sf-ph, .sf-revealbar, .sf-mediabar, .sf-mcover, .sf-menu-btn, .sf-menu').forEach((x) => x.remove());
    return c;
  };
  const parts = selector ? [a.querySelector(selector)] : [...a.children].filter((c) => !/(^|\s)sf-/.test(c.className));
  parts.forEach((n) => n.replaceWith(clean(n)));
};

(async () => {
  const h = await launch();
  try {
    await h.setLevel(3);
    await h.sw.evaluate(() => addWord('ヴァルド', 'spoiler'));
    await h.sw.evaluate(() => chrome.storage.local.set({ introSeen: 1 }));
    const open = async (fixture) => {
      h.setFixture({ theme: 'light', tweets: TWEETS, ...fixture });
      const p = await h.ctx.newPage();
      await p.setViewportSize({ width: 1280, height: 1400 });
      await p.goto('https://x.com/home');
      const n = (fixture && fixture.tweets ? fixture.tweets : TWEETS).length;
      await p.waitForFunction((k) => document.querySelectorAll('article[data-sf-key]').length >= k, n);
      await p.waitForTimeout(200);
      return p;
    };

    for (const newX of [false, true]) {
      const x = newX ? '新しい X' : '旧 X';
      const p = await open({ newX });
      const look = (id) => p.evaluate(LOOK, id);
      const hidden = (l, what) => {
        assert.equal(l.action, 'hide', `${x}: ${what}`);
        assert.deepEqual([l.text, l.photo, l.quote], [false, false, false], `${x}: ${what}: 本文・画像・引用が見えない`);
        assert.ok(l.cover, `${x}: ${what}: 案内とボタンがある`);
      };
      hidden(await look('102'), '最初');
      for (const [sel, what] of [['.main', '列の作り直し'], ['', '中身ぜんぶの作り直し']]) {
        await p.evaluate(REMOUNT, ['102', sel]);
        await p.waitForTimeout(400);
        hidden(await look('102'), what);
      }
      // 画像だけ隠している投稿
      const pic = newX ? '[id$="-attachments"]' : '[data-testid="tweetPhoto"]';
      const covered = (l, what) => {
        assert.equal(l.action, 'blurMedia', `${x}: ${what}`);
        assert.ok(l.text, `${x}: ${what}: 本文は読める`);
        assert.ok(!l.photo, `${x}: ${what}: 画像は見えない`);
        assert.ok(l.picCover, `${x}: ${what}: 画像の上にカバーとボタンがある`);
      };
      covered(await look('103'), '画像のカバー');
      for (const [sel, what] of [[pic, '画像の作り直し'], ['.main', '列の作り直し'], ['', '中身ぜんぶの作り直し']]) {
        await p.evaluate(REMOUNT, ['103', sel]);
        await p.waitForTimeout(400);
        covered(await look('103'), what);
      }
      // 「表示する」で開いた投稿は、作り直されても開いたまま。閉じるボタンの帯も戻る
      await p.locator('article[data-sf-key="104"] .sf-ph button', { hasText: '表示する' }).click();
      await p.waitForTimeout(200);
      await p.evaluate(REMOUNT, ['104', '.main']);
      await p.waitForTimeout(400);
      const seen = await look('104');
      assert.deepEqual([seen.action, seen.text, seen.photo, seen.bar], ['show', true, true, true], `${x}: 開いた投稿`);
      await p.close();
    }

    // 案内を付けるたびに、投稿の中を作り直すページ。固まらず、隠した中身も出てこない
    {
      const p = await open();
      const r = await Promise.race([
        p.evaluate(async () => {
          const a = [...document.querySelectorAll('article[data-sf-key]')].find((n) => n.dataset.sfKey === '102');
          const src = a.querySelector('.main').cloneNode(true);
          for (const n of [src, ...src.querySelectorAll('*')]) for (const k of Object.keys(n.dataset || {})) if (/^sf[A-Z]/.test(k)) delete n.dataset[k];
          src.querySelectorAll('.sf-ph').forEach((n) => n.remove());
          let count = 0;
          let shown = 0;
          const remount = () => {
            count++;
            if (count < 5000) a.querySelector('.main').replaceWith(src.cloneNode(true));
          };
          new MutationObserver((rs) => {
            if (rs.some((m) => [...m.addedNodes].some((n) => n.className && String(n.className).includes('sf-ph')))) remount();
          }).observe(a, { childList: true, subtree: true });
          let frames = 0;
          const watch = () => {
            frames++;
            const t = a.querySelector('[data-testid="tweetText"]');
            const b = t && t.getBoundingClientRect();
            if (b && b.height > 0 && getComputedStyle(t).visibility !== 'hidden') shown++;
            requestAnimationFrame(watch);
          };
          requestAnimationFrame(watch);
          remount();
          await new Promise((ok) => setTimeout(ok, 3000));
          return { count, frames, shown };
        }),
        new Promise((ok) => setTimeout(() => ok(null), 20000)),
      ]);
      assert.ok(r, '作り直しの繰り返しで、ページが固まった');
      assert.ok(r.count < 40, `作り直しが止まらない（${r.count} 回）`);
      assert.ok(r.frames > 60, `描画が止まった（3 秒で ${r.frames} フレーム）`);
      assert.equal(r.shown, 0, '作り直しの間に、隠した本文が描かれた');
      await p.close();
    }

    // html の class を書き直すページ
    {
      const p = await open();
      await p.evaluate(() => (document.documentElement.className = 'theirs'));
      await p.waitForFunction(() => document.documentElement.classList.contains('sf-on') && document.documentElement.classList.contains('theirs'), null, { timeout: 2000 });
      const n = await p.evaluate(async () => {
        let count = 0;
        const html = document.documentElement;
        const mo = new MutationObserver(() => {
          if (count < 3000 && html.className !== 'theirs') {
            count++;
            html.className = 'theirs';
          }
        });
        mo.observe(html, { attributes: true, attributeFilter: ['class'] });
        html.className = 'theirs2';
        await new Promise((ok) => setTimeout(ok, 1500));
        mo.disconnect();
        return count;
      });
      assert.ok(n < 20, `html の class の書き合いが止まらない（${n} 回）`);
      await p.close();
    }

    // ID が読めない投稿の「ネタバレが見えた」
    {
      const p = await open({ tweets: [TWEETS[0], { id: '201', handle: 'shop_ad', name: 'お店', text: '広告の文です。冬のくつが半額' }] });
      const ad = p.locator('article').nth(1);
      await ad.evaluate((a) => {
        a.querySelectorAll('a[href*="/status/"]').forEach((n) => n.remove());
        a.querySelector('[data-testid="tweetText"]').append(' 送料無料');
      });
      await p.waitForFunction(() => document.querySelectorAll('article')[1].dataset.sfKey !== '201');
      const act = () => ad.evaluate((a) => a.dataset.sfAction);
      const press = async () => {
        await ad.hover();
        await ad.locator('.sf-menu-btn').click({ force: true });
        await p.locator('.sf-menu button', { hasText: 'ネタバレが見えた' }).click();
        await p.waitForFunction(() => document.querySelectorAll('article')[1].dataset.sfAction === 'hide', null, { timeout: 1500 });
      };
      await press();
      assert.match(await p.locator('.sf-toast').innerText(), /この画面で隠しました/);
      await p.locator('.sf-toast button', { hasText: '取り消す' }).click();
      await p.waitForFunction(() => document.querySelectorAll('article')[1].dataset.sfAction === 'show', null, { timeout: 1500 });
      await press();
      await h.sw.evaluate(() => addWord('ミルシェ', 'spoiler')); // 語が届いて判定し直しても、隠れたまま
      await p.waitForTimeout(500);
      assert.equal(await act(), 'hide');
      await ad.locator('.sf-ph button', { hasText: '表示する' }).click();
      await ad.locator('.sf-revealbar button', { hasText: 'もう隠さない' }).click();
      await p.waitForTimeout(300);
      assert.equal(await act(), 'show');
      await p.close();
    }

    // 拡張機能を無効にしたとき
    {
      const p = await open();
      const c = await h.ctx.newPage();
      await c.goto('chrome://extensions/');
      await c.evaluate((id) => new Promise((ok) => chrome.management.setEnabled(id, false, ok)), h.extId);
      await p.bringToFront();
      const bar = p.locator('.sf-stop');
      await bar.waitFor({ timeout: 20000 });
      assert.match(await bar.innerText(), /読み込み直す/);
      const l = await p.evaluate(LOOK, '102');
      assert.deepEqual([l.text, l.photo, l.quote], [false, false, false], '無効にしても、隠した投稿が急に出てこない');
      await bar.locator('button', { hasText: 'あとで' }).click();
      assert.equal(await bar.count(), 0);
      await p.close();
    }
    console.log('OK: X が投稿を作り直しても隠れたまま・固まらない・ID のない投稿・無効にしたときの知らせ');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
