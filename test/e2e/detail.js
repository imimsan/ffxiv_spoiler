// 投稿の傘のボタンの位置（2026-12-20 の決定）: 名前の行の右上、X の「…」と Grok のボタンのさらに左。
// タイムラインも、開いた投稿（詳細画面）も、その下の返信も同じ。
// 経緯: 左下だと詳細画面で「返信をポスト」の自分のアイコンに重なり、日時の行の右端に移しても「治ってない」だった。
//   - X のボタン（「…」・Grok）に重ならず、そのすぐ左に、同じ高さで並ぶ
//   - 名前・@ID・本文に重ならない
//   - 押すとメニューが開く
// 旧 X・新しい X、タイムライン・詳細画面で確かめる。サーバーなしで動く。
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const FOCAL = { id: '801', handle: 'video_user', name: 'どうが', text: '音声認識ソフトを公開しました', media: '#222, #555', reply: true };
const OTHERS = [
  { id: '802', handle: 'reply_one', name: 'へんしん', text: 'すごい！' },
  { id: '803', handle: 'reply_two', name: 'ふたりめ', text: 'ためしてみます', quote: { id: '700', handle: 'q_user', name: 'いんよう', text: '引用元の投稿' } },
];
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function check(p, art, label) {
  await art.hover({ position: { x: 200, y: 60 } });
  const btn = art.locator(':scope > .sf-menu-btn');
  await btn.waitFor({ state: 'visible' });
  const b = await btn.boundingBox();
  const caret = await art.locator('.caret').first().boundingBox();
  const grok = await art.locator('.hb').first().boundingBox();
  assert.ok(!overlap(b, caret) && !overlap(b, grok), `${label}: X のボタンに重ならない ${JSON.stringify({ b, grok, caret })}`);
  assert.ok(b.x + b.width <= grok.x && grok.x - (b.x + b.width) < 12, `${label}: Grok のボタンのすぐ左 ${JSON.stringify({ b, grok })}`);
  assert.ok(Math.abs(b.y + b.height / 2 - (caret.y + caret.height / 2)) < 3, `${label}: 「…」と同じ高さ`);
  for (const sel of ['.name', '.text', '.sub']) {
    // 文字そのものの範囲で比べる（箱が横に広がっていても、文字がなければ重なっていない）
    const rects = await art.locator(sel).evaluateAll((ns) =>
      ns.map((n) => {
        const r = document.createRange();
        r.selectNodeContents(n);
        return r.getBoundingClientRect().toJSON();
      })
    );
    for (const r of rects) {
      if (r.width) assert.ok(!overlap(b, r), `${label}: ${sel} に重ならない ${JSON.stringify({ b, r })}`);
    }
  }
  await btn.click();
  await p.waitForSelector('.sf-menu');
  await p.keyboard.press('Escape');
  await p.mouse.click(5, 5);
}

(async () => {
  const h = await launch();
  try {
    await h.setLevel(3);
    for (const newX of [false, true]) {
      const label = newX ? '新しい X' : '旧 X';
      for (const theme of ['dark', 'light']) {
        // タイムライン（引用つきの投稿も）
        h.setFixture({ theme, tweets: [Object.assign({}, FOCAL, { reply: false }), ...OTHERS], newX });
        const t = await h.ctx.newPage();
        await t.setViewportSize({ width: 1280, height: 900 });
        await t.goto('https://x.com/home');
        await t.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);
        for (let i = 0; i < 3; i++) await check(t, t.locator('article[data-sf-done]').nth(i), `${label}・${theme} タイムライン ${i + 1} 件目`);
        await t.close();
      }
      // 詳細画面（開いた投稿と、その下の返信）
      h.setFixture({ theme: 'dark', tweets: [FOCAL, ...OTHERS], newX });
      const p = await h.ctx.newPage();
      await p.setViewportSize({ width: 1280, height: 900 });
      await p.goto('https://x.com/video_user/status/801');
      await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);
      const f0 = p.locator('article[data-sf-done]').nth(0);
      await f0.hover({ position: { x: 200, y: 60 } });
      const me = await f0.locator('.reply-row .me').boundingBox();
      const b = await f0.locator(':scope > .sf-menu-btn').boundingBox();
      await check(p, f0, `${label} 詳細画面`);
      assert.ok(!overlap(b, me), `${label} 詳細画面: 返信の欄の自分のアイコンに重ならない`);
      await check(p, p.locator('article[data-sf-done]').nth(1), `${label} 詳細画面の返信`);
      await p.close();
      console.log(`${label}: タイムライン（ライト・ダーク・引用つき）と詳細画面で、傘は「…」の左`);
    }
    console.log('OK: 傘のボタンは名前の行の右上（X の「…」・Grok の左）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
