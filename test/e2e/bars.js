// 開いた投稿の帯と、画像のカバーの置き場所。
//   - 隠した投稿を開いたときの帯は、カバーのあったところ（名前の行のすぐ下・本文の上）に出る。「表示する」と「隠す」が同じ場所になる
//   - 画像を隠した投稿を開いたときの帯は、画像のすぐ下に出る
//   - 画像を隠しているあいだの操作は、画像の枠の中に置く（帯を足さないので、投稿の高さは変わらない）
//   - どれも、ボタンの行（返信・いいねなど）・次の投稿と重ならず、投稿からはみ出さず、切れない（2026-12-20・21 の報告「UI崩れ」「帯が出ない」）
//   - X の作りが違うとき（ボタンの行が下に貼り付く・開いたページ・引用つき・旧 X・新 X）も同じ。
//     ボタンの行が貼り付いていて画像の下に場所がないときだけ、投稿のすぐ下（外）に置き直す
// サーバーの代わりに差し替えで答える（本番には送らない）
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const TWEETS = [
  { id: '961', handle: 'a_user', name: 'いちばん', text: 'ネタバレの本文', media: '#123, #456' },
  { id: '962', handle: 'b_user', name: 'にばんめ', text: '景色の写真', media: '#fb8500, #ffb703' },
  { id: '963', handle: 'c_user', name: 'さんばん', text: 'ふつうの投稿' },
];
// 本物の X と同じく、縦のスクロールバーをいつも出しておく（投稿を開いて高さが変わっても、列の幅と位置が動かないように）
const SCROLL = 'html{overflow-y:scroll}';
// X の作りが違うときをまねる: ボタンの行が投稿の列の下端に貼り付いている
const STUCK = '.main{position:relative} .actions{position:absolute;left:0;right:0;bottom:0;background:inherit}';
const MEDIA = '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [id$="-attachments"]';

// ページの読み込みと同時に、作りの違いをまねる CSS を入れる
function addCss(css) {
  document.addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
  });
}

// 帯の場所を測る。under: 帯のすぐ上にあるもの（名前の行 'head' か、画像の目印）。
// 名前の行は、名前と X の「…」の両方が入った箱で測る（名前の文字で測ると、書体の高さで値が変わる）
const barAt = (p, id, under) =>
  p.evaluate(
    ([id, under]) => {
      const a = document.querySelector(`article[data-sf-key="${id}"]`);
      const after = a.nextElementSibling;
      const bar = a.querySelector('.sf-revealbar') || (after && after.matches('.sf-revealbar.sf-bar-out') ? after : null);
      if (!bar) return { found: false };
      const out = bar.classList.contains('sf-bar-out');
      const b = bar.getBoundingClientRect();
      const box = (n) => (n && n.getClientRects().length ? n.getBoundingClientRect() : null);
      const group = [...a.querySelectorAll('[role="group"]')].map(box).find(Boolean);
      const cell = a.closest('li, [data-testid="cellInnerDiv"]');
      const next = box(cell && cell.nextElementSibling);
      const text = box(a.querySelector('.text'));
      const head = () => {
        let n = a.querySelector('.name');
        while (n !== a && !n.querySelector('.hb')) n = n.parentElement;
        return n;
      };
      const up = under === 'head' ? box(head()) : [...a.querySelectorAll(under)].map(box).filter(Boolean).pop();
      const at = a.getBoundingClientRect();
      const hit = (x, y) => (y > innerHeight ? true : !!document.elementFromPoint(x, y)?.closest('.sf-revealbar'));
      let clipped = false;
      for (let n = bar.parentElement; n && n !== document.body; n = n.parentElement) {
        const r = n.getBoundingClientRect();
        const cs = getComputedStyle(n);
        if ((cs.overflowX !== 'visible' || cs.overflowY !== 'visible') && (b.bottom > r.bottom + 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.left < r.left - 1)) clipped = true;
      }
      return {
        found: true,
        size: b.width > 200 && b.height > 20,
        gap: Math.round(b.top - up.bottom),
        aboveText: !text || b.bottom <= text.top + 1,
        overlapsActions: !!(group && b.top < group.bottom - 1 && b.bottom > group.top + 1),
        overlapsNext: !!(next && b.bottom > next.top + 1),
        out,
        inPlace: b.left >= at.left - 1 && b.right <= at.right + 1 && (out ? b.top >= at.bottom - 1 && b.top <= at.bottom + 16 : b.top >= at.top - 1 && b.bottom <= at.bottom + 1),
        onTop: hit(b.left + 20, b.top + b.height / 2) && hit(b.right - 20, b.top + b.height / 2),
        clipped,
      };
    },
    [id, under]
  );
async function checkBar(p, tag, id, { under, aboveText, out = false }) {
  await p.waitForTimeout(250);
  const r = await barAt(p, id, under);
  assert.ok(r.found, `${tag}: 帯が見つからない`);
  if (!out) assert.ok(r.gap >= -1 && r.gap <= 16, `${tag}: 帯がカバーのあったところ（${under} のすぐ下）にない ${JSON.stringify(r)}`);
  delete r.gap;
  assert.deepEqual(r, { found: true, size: true, aboveText, overlapsActions: false, overlapsNext: false, out, inPlace: true, onTop: true, clipped: false }, tag);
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
  const ready = (p) => p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length >= 3);
  try {
    await h.sw.evaluate(() => sync());
    for (const stuck of [false, true]) {
      for (const newX of [false, true]) {
        for (const theme of ['light', 'dark']) {
          const tag = `${newX ? '新' : '旧'} X・${theme}${stuck ? '・ボタンの行が下に貼り付く作り' : ''}`;
          await h.setLevel(1);
          h.setFixture({ theme, newX, tweets: TWEETS });
          const p = await h.ctx.newPage();
          await p.addInitScript(addCss, SCROLL + (stuck ? STUCK : ''));
          await p.goto('https://x.com/home');
          await ready(p);
          await p.evaluate(() => document.querySelectorAll('.sf-toast').forEach((t) => t.remove()));
          const a = p.locator('article[data-sf-key="961"]');
          const show = await a.locator('.sf-ph button:has-text("表示する")').boundingBox();
          // 5 秒だけ見る
          await a.locator('.sf-ph button:has-text("5 秒だけ見る")').click();
          await checkBar(p, `${tag}・5 秒だけ見る`, '961', { under: 'head', aboveText: true });
          if (theme === 'light' && !stuck) await p.screenshot({ path: `/tmp/shots/bar-${newX ? 'new' : 'old'}.png` });
          // このまま表示 → 「…で隠していました」の帯。「隠す」は、さっき「表示する」があったところに出る
          await p.locator('.sf-revealbar button:has-text("このまま表示")').click();
          await checkBar(p, `${tag}・表示したあと`, '961', { under: 'head', aboveText: true });
          const hide = await a.locator('.sf-revealbar button:text-is("隠す")').boundingBox();
          assert.ok(Math.abs(hide.x - show.x) <= 2 && Math.abs(hide.width - show.width) <= 2 && Math.abs(hide.y - show.y) <= 8, `${tag}: 「隠す」が「表示する」の場所にない ${JSON.stringify([show, hide])}`);
          await p.close();

          // 画像を隠した投稿（強さ 5）: 操作は画像の枠の中。帯は足さない
          await h.setLevel(5);
          const q = await h.ctx.newPage();
          await q.addInitScript(addCss, SCROLL + (stuck ? STUCK : ''));
          await q.goto('https://x.com/home');
          await ready(q);
          const cover = await q.$eval('article[data-sf-key="962"]', (art, MEDIA) => {
            const c = art.querySelector('.sf-mcover');
            const m = [...art.querySelectorAll(MEDIA)].pop().getBoundingClientRect();
            const r = c.getBoundingClientRect();
            const card = c.querySelector('.sf-card').getBoundingClientRect();
            const hit = (x, y) => !!document.elementFromPoint(x, y)?.closest('.sf-mcover');
            return {
              covers: art.querySelectorAll('.sf-mcover').length,
              bars: art.querySelectorAll('.sf-mediabar, .sf-revealbar').length,
              fills: Math.abs(r.width - m.width) < 3 && Math.abs(r.height - m.height) < 3 && Math.abs(r.top - m.top) < 3,
              onTop: hit(r.left + 12, r.top + 12) && hit(r.right - 12, r.bottom - 12) && hit(r.left + r.width / 2, r.top + r.height / 2),
              cardInside: card.left >= r.left && card.right <= r.right && card.top >= r.top && card.bottom <= r.bottom,
              photo: [...art.querySelectorAll('.photo')].every((n) => getComputedStyle(n).visibility === 'hidden' || getComputedStyle(n.firstElementChild || n).visibility === 'hidden'),
              buttons: [...c.querySelectorAll('button')].map((b) => b.textContent),
            };
          }, MEDIA);
          assert.deepEqual(cover, { covers: 1, bars: 0, fills: true, onTop: true, cardInside: true, photo: true, buttons: ['5 秒だけ見る', '表示する'] }, `${tag}: 画像のカバー`);
          // 開いたあとの帯は、画像のすぐ下
          await q.locator('article[data-sf-key="962"] .sf-mcover button:has-text("表示する")').click();
          await checkBar(q, `${tag}・画像を表示したあと`, '962', { under: MEDIA, aboveText: false, out: stuck });
          await q.close();
        }
      }
    }

    // 投稿を開いたページ（2026-12-21 報告「開いた状態で 5 秒だけ見るを押すと帯が出ない」）。
    // 操作の行が高さの決まった横並びの箱に入っている作りでも、引用つきでも、切れずに同じところに出る。
    // 名前の行や本文が、列の箱なしで投稿のすぐ下に並ぶ作り（flat でない形）でも同じ（帯がボタンの行の下、画面の外に出ていた）
    await h.setLevel(1);
    for (const newX of [false, true]) {
      for (const [actWrap, quote, flat] of [[true, true, true], [true, false, true], [false, true, true], [false, false, true], [true, true, false], [false, false, false]]) {
        const tag = `${newX ? '新' : '旧'} X・詳細${flat ? '' : '・列の箱がない'}${actWrap ? '・操作の行が横並びの箱の中' : ''}${quote ? '・引用つき' : ''}`;
        const focal = { id: '971', handle: 'focal_b', name: 'せんとう', text: '詳細ページの投稿', reply: true, flat, actWrap };
        const under = flat ? '.focal-col > .row' : ':scope > .row';
        if (quote) focal.quote = { id: '700', handle: 'q_user', name: 'いんよう', text: '引用の本文', media: '#333, #777' };
        h.setFixture({ theme: 'dark', newX, tweets: [focal, ...TWEETS.slice(1)] });
        const p = await h.ctx.newPage();
        await p.goto('https://x.com/home');
        await ready(p);
        const a = p.locator('article[data-sf-key="971"]');
        await a.locator('.sf-ph button:has-text("5 秒だけ見る")').click();
        await p.waitForTimeout(300);
        if (actWrap && quote) await p.screenshot({ path: `/tmp/shots/detail-bar-${newX ? 'new' : 'old'}.png`, fullPage: true }).catch(() => {});
        await checkBar(p, `${tag}・5 秒だけ見る`, '971', { under, aboveText: true });
        assert.match(await p.textContent('.sf-revealbar .sf-count'), /^[1-5]$/);
        await p.locator('.sf-revealbar button:has-text("このまま表示")').click();
        await checkBar(p, `${tag}・表示したあと`, '971', { under, aboveText: true });
        await p.close();
      }
      // 列の箱がない作りで、画像だけを隠していたときは、画像のすぐ下
      const tag = `${newX ? '新' : '旧'} X・詳細・列の箱がない・画像を表示したあと`;
      await h.setLevel(5);
      h.setFixture({ theme: 'dark', newX, tweets: [{ id: '972', handle: 'focal_c', name: 'がぞう', text: '景色の写真', media: '#fb8500, #ffb703', reply: true }, ...TWEETS.slice(1)] });
      const q = await h.ctx.newPage();
      await q.goto('https://x.com/home');
      await ready(q);
      await q.locator('article[data-sf-key="972"] .sf-mcover button:has-text("表示する")').click();
      await checkBar(q, tag, '972', { under: MEDIA, aboveText: false });
      await q.close();
      await h.setLevel(1);
    }

    console.log('OK: 帯はカバーのあったところ（名前の行のすぐ下・画像のすぐ下）に、画像の操作は画像の枠の中に出る。ボタンの行・次の投稿と重ならず、切れない（旧 X・新 X、ライト・ダーク、ボタンの行が貼り付く作り、開いたページ、引用つき）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
