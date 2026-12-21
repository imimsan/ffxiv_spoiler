// 隠した投稿でも、だれの投稿かわかる（2026-12-20 決定）。
//   - アイコンと名前の行はそのまま見せ、その下の本文・画像・引用・操作の行だけを消して「ネタバレの可能性があります」を出す
//   - 名前の行の下（重ならない）に案内を置く
//   - 旧 X・新 X、一覧・詳細ページ（先頭の投稿と返信）で同じ
//   - X が本文を描き直しても、新しい本文は出ない
//   - 「表示する」で全部が元に戻る
// サーバーの代わりに差し替えで答える（本番には送らない）。配られた投稿（みんなの「見えた」）で隠す
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const FOCAL = { id: '951', handle: 'focal_user', name: 'せんとう', text: '詳細ページの投稿', media: '#222, #555', reply: true };
const TWEETS = [
  { id: '952', handle: 'a_user', name: 'いちばん', text: 'ネタバレの本文その1', media: '#123, #456' },
  { id: '953', handle: 'b_user', name: 'にばんめ', text: 'ネタバレの本文その2', quote: { id: '700', handle: 'q_user', name: 'いんよう', text: '引用の本文' } },
  { id: '954', handle: 'c_user', name: 'さんばん', text: 'ふつうの投稿' },
];
const HIDE = ['951', '952', '953'];

function stripHead() {
  document.addEventListener('DOMContentLoaded', () => {
    const a = document.querySelector('.date-row').closest('article');
    const u = a.querySelector('[id$="-author"], [data-testid="User-Name"]');
    u.removeAttribute('id');
    u.removeAttribute('data-testid');
    u.className = '';
    u.style.cssText = 'display:flex;flex-direction:column';
  });
}

(async () => {
  const h = await launch({
    api: (route) => {
      const p = new URL(route.request().url()).pathname;
      if (p === '/v1/version') return route.fulfill({ json: { list: 9, config: 0, checkSeconds: 60 } });
      if (p === '/v1/list') {
        return route.fulfill({ json: { version: 9, spoiler: enc([]), related: enc([]), authors: enc([]), posts: enc(HIDE), counts: { spoiler: 0, related: 0, authors: 0, posts: 3 } } });
      }
      return route.fulfill({ json: { ok: true, reporters: 1, published: false } });
    },
  });
  try {
    await h.sw.evaluate(() => sync());
    await h.setLevel(1);
    // HIDE_HEAD_ONLY_QUOTE=1: 下の「開いたページの引用」だけを流す（直す前の版で同じ見え方になるかを確かめるとき用）
    for (const newX of process.env.HIDE_HEAD_ONLY_QUOTE ? [] : [false, true]) {
      for (const [detail, bare] of [[false, false], [true, false], [true, true]]) {
        const tag = `${newX ? '新' : '旧'} X・${detail ? '詳細' : '一覧'}${bare ? '（名前の行に目印がなく、名前と @ が 2 行）' : ''}`;
        h.setFixture({ theme: 'light', newX, tweets: detail ? [FOCAL, ...TWEETS] : TWEETS });
        const p = await h.ctx.newPage();
        // 本物の X の詳細ページをまねる: 先頭の投稿の名前の行に、タイムラインの目印（id=…-author・x-middot-group・User-Name）がない
        if (bare) await p.addInitScript(stripHead);
        await p.goto('https://x.com/home');
        await p.waitForFunction((n) => document.querySelectorAll('article[data-sf-done]').length >= n, detail ? 4 : 3);
        const rows = await p.$$eval('article[data-sf-action="hide"]', (as) =>
          as.map((a) => {
            const vis = (q) => [...a.querySelectorAll(q)].some((n) => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
            const box = (q) => a.querySelector(q)?.getBoundingClientRect();
            const name = box('.name');
            const ph = box('.sf-ph');
            return {
              head: a.dataset.sfHead,
              name: vis('.name'),
              avatar: vis('.avatar, [data-post-avatar] img'),
              text: vis('.text'),
              photo: vis('.photo'),
              quote: vis('.quote'),
              actions: vis('.actions'),
              ph: vis('.sf-ph'),
              below: !!(name && ph && ph.top >= name.bottom),
            };
          })
        );
        assert.equal(rows.length, detail ? 3 : 2, `${tag}: 隠した数`);
        if (bare) await p.locator('article[data-sf-action="hide"]').first().screenshot({ path: `/tmp/shots/bare-${newX ? 'new' : 'old'}.png` });
        rows.forEach((r, i) => {
          assert.deepEqual(r, { head: '1', name: true, avatar: true, text: false, photo: false, quote: false, actions: false, ph: true, below: true }, `${tag}: 隠した投稿の ${i + 1} 件目 ${JSON.stringify(r)}`);
        });
        // 「5 秒だけ見る」→「いま隠す」のあとも、名前の行は見える（報告の画面はこの状態だった）
        {
          const f = p.locator('article[data-sf-action="hide"]').first();
          await f.locator('.sf-ph button:has-text("5 秒だけ見る")').click();
          await p.locator('.sf-revealbar button:has-text("いま隠す")').click();
          await p.waitForTimeout(300);
          const again = await p.$eval('article[data-sf-action="hide"]', (a) => ({
            head: a.dataset.sfHead,
            name: [...a.querySelectorAll('.name')].some((n) => n.getClientRects().length),
            text: [...a.querySelectorAll('.text')].some((n) => n.getClientRects().length),
            fb: !!a.querySelector('.sf-ph button') && /隠しすぎ/.test(a.querySelector('.sf-ph').textContent),
          }));
          assert.deepEqual(again, { head: '1', name: true, text: false, fb: true }, `${tag}: 見たあとに隠し直したとき`);
        }
        // X が本文を描き直しても（新しい要素に置き換わっても）出ない
        await p.evaluate(() => {
          const a = document.querySelector('article[data-sf-action="hide"]');
          const t = a.querySelector('.text');
          const n = t.cloneNode(true);
          delete n.dataset.sfConceal;
          t.replaceWith(n);
        });
        await p.waitForTimeout(400);
        const leaked = await p.$eval('article[data-sf-action="hide"] .text', (t) => t.getClientRects().length > 0);
        assert.equal(leaked, false, `${tag}: 描き直した本文が見えた`);
        // 「表示する」で元に戻る
        const a = p.locator('article[data-sf-action="hide"]').first();
        await a.locator('.sf-ph button:has-text("表示する")').click();
        await p.waitForTimeout(300);
        const back = await p.$$eval('article[data-sf-action="show"] .text', (ts) => ts.filter((t) => t.getClientRects().length).length);
        assert.ok(back >= 2, `${tag}: 表示したあとに本文が見える`);
        await p.close();
      }
    }
    // 開いたページの投稿が、ほかの投稿を引用しているとき（2026-12-21 報告）。
    // 外側の名前の行に目印がないと、引用された側の名前の行を「残す行」と取り違えて、引用の本文と画像がそのまま見えていた
    for (const newX of [false, true]) {
      // 並び: flat は本物の X に近い形（見出し・本文・引用・日時が 1 つの列にじかに並ぶ）。報告の形は「目印なし・本文あり・flat」
      for (const [bare, withText, flat] of [[true, true, true], [true, false, true], [false, true, true], [false, false, true], [true, true, false], [true, false, false], [false, true, false]]) {
        const tag = `${newX ? '新' : '旧'} X・詳細・引用つき（${bare ? '名前の行に目印なし' : '目印あり'}・${withText ? '本文あり' : '本文なし'}・${flat ? '1 つの列に並ぶ形' : '本文を箱で包んだ形'}）`;
        const focal = { id: '951', handle: 'focal_user', name: 'せんとう', text: withText ? '詳細ページの投稿' : '', reply: true, flat, quote: { id: '700', handle: 'q_user', name: 'いんよう', text: '引用の本文', media: '#333, #777' } };
        h.setFixture({ theme: 'dark', newX, tweets: [focal, ...TWEETS] });
        const p = await h.ctx.newPage();
        if (bare) await p.addInitScript(stripHead);
        await p.goto('https://x.com/home');
        await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length >= 4);
        const look = () =>
          p.$eval('.date-row', (d) => {
            const a = d.closest('article');
            const vis = (q) => [...a.querySelectorAll(q)].some((n) => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden');
            const name = a.querySelector('.name')?.getBoundingClientRect();
            const ph = a.querySelector('.sf-ph')?.getBoundingClientRect();
            return {
              action: a.dataset.sfAction,
              author: a.dataset.sfH,
              head: a.dataset.sfHead,
              name: vis('.name'),
              text: vis('.text'),
              quote: vis('.quote'),
              quoteName: vis('.qname'),
              quoteText: vis('.qtext'),
              quotePhoto: vis('.qphoto'),
              date: vis('.date-row'),
              ph: vis('.sf-ph'),
              below: !!(name && ph && ph.top >= name.bottom),
            };
          });
        // 報告と同じ形は、確かめる前に写真を撮る（直す前の版で流したときにも残るように）
        if (bare && withText && flat) await p.locator('.date-row').locator('xpath=ancestor::article').screenshot({ path: `/tmp/shots/quote-${newX ? 'new' : 'old'}.png` }).catch(() => {});
        assert.deepEqual(
          await look(),
          { action: 'hide', author: 'focal_user', head: '1', name: true, text: false, quote: false, quoteName: false, quoteText: false, quotePhoto: false, date: false, ph: true, below: true },
          `${tag}: 隠したとき`
        );
        // 「表示する」で、引用もいっしょに元に戻る
        await p.locator('.date-row').locator('xpath=ancestor::article').locator('.sf-ph button:has-text("表示する")').click();
        await p.waitForTimeout(300);
        const back = await look();
        assert.equal(back.action, 'show', `${tag}: 表示したあと`);
        assert.ok(back.quote && back.quoteText && back.quotePhoto && back.date, `${tag}: 表示したあとに引用が見える ${JSON.stringify(back)}`);
        await p.close();
      }
    }
    console.log('OK: 隠した投稿でもアイコンと名前の行は見せ、本文・画像・引用だけ隠す（旧 X・新 X、一覧・詳細、描き直し、表示する、開いたページの引用）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
