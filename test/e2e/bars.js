// 帯が投稿のボタンの行（返信・いいねなど）に重ならない（2026-12-20 報告「UI崩れ」）。
//   - 「5 秒だけ見る」の帯・「表示する」のあとの帯・画像を隠した帯は、ボタンの行のすぐ下に置く
//   - ボタンの行と重ならず、投稿からはみ出さない
//   - X の作りが違って重なったとき（ボタンの行が下に貼り付く作りをまねる）は、投稿のすぐ下に置き直す
//   - 旧 X・新 X、ライト・ダーク
// サーバーの代わりに差し替えで答える（本番には送らない）
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const TWEETS = [
  { id: '961', handle: 'a_user', name: 'いちばん', text: 'ネタバレの本文', media: '#123, #456' },
  { id: '962', handle: 'b_user', name: 'にばんめ', text: '景色の写真', media: '#fb8500, #ffb703' },
  { id: '963', handle: 'c_user', name: 'さんばん', text: 'ふつうの投稿' },
];
// X の作りが違うときをまねる: ボタンの行が投稿の列の下端に貼り付いている
const STUCK = '.main{position:relative} .actions{position:absolute;left:0;right:0;bottom:0;background:inherit}';

// ページの読み込みと同時に、作りの違いをまねる CSS を入れる
function stuckCss(css) {
  document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
  });
}

async function check(p, tag, kind) {
  await p.waitForTimeout(250);
  const r = await p.evaluate((kind) => {
    const bar = document.querySelector(kind);
    if (!bar) return { found: false };
    const a = document.querySelector('article[data-sf-key="961"], article[data-sf-key="962"]') && [...document.querySelectorAll('article[data-sf-done]')].find((x) => x.contains(bar) || x.nextElementSibling === bar || x.parentElement.contains(bar) && x.dataset.sfBar);
    const g = [...a.querySelectorAll('[role="group"]')].find((n) => n.getClientRects().length);
    const b = bar.getBoundingClientRect();
    const gr = g ? g.getBoundingClientRect() : null;
    const ar = a.getBoundingClientRect();
    const next = a.closest('li, [data-testid="cellInnerDiv"]').nextElementSibling;
    const nr = next ? next.getBoundingClientRect() : null;
    return {
      found: true,
      overlapGroup: !!(gr && b.top < gr.bottom - 1 && b.bottom > gr.top + 1),
      overlapNext: !!(nr && b.bottom > nr.top + 1),
      belowGroup: !gr || b.top >= gr.bottom - 1,
      out: bar.classList.contains('sf-bar-out'),
      insideOrJustBelow: b.top >= ar.top - 1,
    };
  }, kind);
  assert.equal(r.found, true, `${tag}: 帯が見つからない`);
  assert.equal(r.overlapGroup, false, `${tag}: ボタンの行と重なった ${JSON.stringify(r)}`);
  assert.equal(r.overlapNext, false, `${tag}: 次の投稿と重なった ${JSON.stringify(r)}`);
  assert.equal(r.belowGroup, true, `${tag}: ボタンの行の下にない ${JSON.stringify(r)}`);
  assert.equal(r.insideOrJustBelow, true, `${tag}: ${JSON.stringify(r)}`);
  return r;
}

(async () => {
  const h = await launch({
    api: (route) => {
      const p = new URL(route.request().url()).pathname;
      if (p === '/v1/version') return route.fulfill({ json: { list: 11, config: 0, checkSeconds: 60 } });
      if (p === '/v1/list') {
        return route.fulfill({ json: { version: 11, spoiler: enc([]), related: enc([]), authors: enc([]), posts: enc(['961', '971']), counts: { spoiler: 0, related: 0, authors: 0, posts: 1 } } });
      }
      return route.fulfill({ json: { ok: true, reporters: 1, published: false } });
    },
  });
  let outs = 0;
  try {
    await h.sw.evaluate(() => sync());
    for (const stuck of [false, true]) {
      for (const newX of [false, true]) {
        for (const theme of ['light', 'dark']) {
          const tag = `${newX ? '新' : '旧'} X・${theme}${stuck ? '・ボタンの行が下に貼り付く作り' : ''}`;
          await h.setLevel(1);
          h.setFixture({ theme, newX, tweets: TWEETS });
          const p = await h.ctx.newPage();
          if (stuck) await p.addInitScript(stuckCss, STUCK);
          await p.goto('https://x.com/home');
          await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length >= 3);
          await p.evaluate(() => document.querySelectorAll('.sf-toast').forEach((t) => t.remove()));
          const a = p.locator('article[data-sf-action="hide"]').first();
          // 5 秒だけ見る
          await a.locator('.sf-ph button:has-text("5 秒だけ見る")').click();
          let r = await check(p, `${tag}・5 秒だけ見る`, '.sf-revealbar');
          outs += r.out ? 1 : 0;
          if (theme === 'light' && !stuck) await p.screenshot({ path: `/tmp/shots/bar-${newX ? 'new' : 'old'}.png` });
          // このまま表示 → 「…で隠していました」の帯
          await p.locator('.sf-revealbar button:has-text("このまま表示")').click();
          r = await check(p, `${tag}・表示したあと`, '.sf-revealbar');
          outs += r.out ? 1 : 0;
          await p.close();
          // 画像を隠した帯（強さ 5）
          await h.setLevel(5);
          const q = await h.ctx.newPage();
          if (stuck) await q.addInitScript(stuckCss, STUCK);
          await q.goto('https://x.com/home');
          await q.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length >= 3);
          r = await check(q, `${tag}・画像を隠した帯`, '.sf-mediabar');
          // 理由は文で言う（強さ 5 は「すべての画像を隠す設定」、FF14 勢なら「FF14をプレイしている人の投稿のため、…」）
          assert.match(await q.textContent('.sf-mediabar .sf-msg'), /画像・動画を隠しています/);
          await q.close();
        }
      }
    }
    assert.ok(outs > 0, '貼り付く作りで、投稿の下に置き直していない');
    // 投稿を開いたページ（2026-12-21 報告「開いた状態で 5 秒だけ見るを押すと帯が出ない」）。
    // 帯は、操作の行の下・返信の欄の上に、切れずに出る。操作の行が高さの決まった横並びの箱に入っている作りでも同じ
    const detailBar = (p, kind) =>
      p.evaluate((kind) => {
        const a = document.querySelector('.date-row').closest('article');
        const next = a.nextElementSibling;
        const bar = a.querySelector(kind) || (next && next.matches(kind) ? next : null);
        if (!bar) return { found: false };
        const b = bar.getBoundingClientRect();
        const g = a.querySelector('.actions').getBoundingClientRect();
        const reply = a.querySelector('.reply-row').getBoundingClientRect();
        let clipped = false;
        for (let n = bar.parentElement; n && n !== document.body; n = n.parentElement) {
          const r = n.getBoundingClientRect();
          const cs = getComputedStyle(n);
          if ((cs.overflowX !== 'visible' || cs.overflowY !== 'visible') && (b.bottom > r.bottom + 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.left < r.left - 1)) clipped = true;
        }
        return { found: true, size: b.width > 200 && b.height > 20, belowGroup: b.top >= g.bottom - 1, aboveReply: b.bottom <= reply.top + 1, clipped };
      }, kind);
    const GOOD = { found: true, size: true, belowGroup: true, aboveReply: true, clipped: false };
    await h.setLevel(1);
    for (const newX of [false, true]) {
      for (const [actWrap, quote] of [[true, true], [true, false], [false, true], [false, false]]) {
        const tag = `${newX ? '新' : '旧'} X・詳細${actWrap ? '・操作の行が横並びの箱の中' : ''}${quote ? '・引用つき' : ''}`;
        const focal = { id: '971', handle: 'focal_b', name: 'せんとう', text: '詳細ページの投稿', reply: true, flat: true, actWrap };
        if (quote) focal.quote = { id: '700', handle: 'q_user', name: 'いんよう', text: '引用の本文', media: '#333, #777' };
        h.setFixture({ theme: 'dark', newX, tweets: [focal, ...TWEETS.slice(1)] });
        const p = await h.ctx.newPage();
        await p.goto('https://x.com/home');
        await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length >= 3);
        const a = p.locator('.date-row').locator('xpath=ancestor::article');
        await a.locator('.sf-ph button:has-text("5 秒だけ見る")').click();
        await p.waitForTimeout(300);
        // 報告の形は、確かめる前に写真を撮る（直す前の版で流したときにも残るように）
        if (actWrap && quote) await p.screenshot({ path: `/tmp/shots/detail-bar-${newX ? 'new' : 'old'}.png`, fullPage: true }).catch(() => {});
        assert.deepEqual(await detailBar(p, '.sf-revealbar'), GOOD, `${tag}・5 秒だけ見る`);
        assert.match(await p.textContent('.sf-revealbar .sf-msg'), /あと \d 秒で隠します/);
        await p.locator('.sf-revealbar button:has-text("このまま表示")').click();
        await p.waitForTimeout(300);
        assert.deepEqual(await detailBar(p, '.sf-revealbar'), GOOD, `${tag}・表示したあと`);
        await p.close();
      }
    }

    console.log('OK: 帯は投稿のボタンの行に重ならない（5 秒だけ見る・表示したあと・画像の帯、旧 X・新 X、ライト・ダーク、作りが違うときは投稿の下へ、開いたページでは操作の行の下・返信の欄の上）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
