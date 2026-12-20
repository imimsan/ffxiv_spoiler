// 開いた投稿（詳細画面）の傘のボタンの位置（2026-12-20 の報告「ポスト開いたときの傘アイコンの位置がおかしい」）。
// 詳細画面では投稿の中、本文の下に「返信をポスト」の欄（左に自分のアイコン）があり、
// ふだんの位置（左下）だと自分のアイコンに重なっていた。
//   - 詳細画面: 傘のボタンは日時と表示回数の行の右端。返信の欄・ボタンの列・「関連性が高い」の行に重ならない
//   - タイムライン: 今までどおり左下（投稿者のアイコンの下）
// 旧 X・新しい X の両方で確かめる。サーバーなしで動く。
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const FOCAL = { id: '801', handle: 'video_user', name: 'どうが', text: '音声認識ソフトを公開しました\n動画で紹介します', media: '#222, #555', reply: true };
const OTHERS = [
  { id: '802', handle: 'reply_one', name: 'へんしん', text: 'すごい！' },
  { id: '803', handle: 'reply_two', name: 'ふたりめ', text: 'ためしてみます' },
];
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

(async () => {
  const h = await launch();
  try {
    await h.setLevel(3);
    for (const newX of [false, true]) {
      const label = newX ? '新しい X' : '旧 X';
      // 詳細画面
      h.setFixture({ theme: 'dark', tweets: [FOCAL, ...OTHERS], newX });
      const p = await h.ctx.newPage();
      await p.setViewportSize({ width: 1280, height: 900 });
      await p.goto('https://x.com/video_user/status/801');
      await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);
      const focal = p.locator('article >> nth=0');
      await focal.hover({ position: { x: 300, y: 40 } });
      const btn = focal.locator(':scope > .sf-menu-btn');
      await btn.waitFor({ state: 'visible' });
      const b = await btn.boundingBox();
      const art = await focal.boundingBox();
      // 日時と表示回数の行の右端に置く（2026-12-20「まだおかしい」: 返信の欄の上の空きでは浮いて見えた）
      const date = await focal.locator('.date-row').boundingBox();
      assert.ok(Math.abs(b.y + b.height / 2 - (date.y + date.height / 2)) < 4, `${label} 詳細画面: 傘は日時の行の高さ ${JSON.stringify({ b, date })}`);
      assert.ok(art.x + art.width - (b.x + b.width) < 20, `${label} 詳細画面: 傘は右端`);
      for (const sel of ['.actions .act', '.sort-row > *', '.reply-row', '.reply-row .me', '.date-row a']) {
        for (const r of await focal.locator(sel).evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().toJSON()))) {
          assert.ok(!overlap(b, r), `${label} 詳細画面: 傘が ${sel} に重ならない ${JSON.stringify({ b, r })}`);
        }
      }
      await btn.click();
      await p.waitForSelector('.sf-menu >> text=@video_user を FF14 勢に登録');
      await p.keyboard.press('Escape');
      // 返信（詳細画面の下の投稿）は、タイムラインと同じ左下
      const r = p.locator('article >> nth=1');
      await r.hover();
      const rb = await r.locator(':scope > .sf-menu-btn').boundingBox();
      const ra = await r.boundingBox();
      assert.ok(rb.x - ra.x < 40 && ra.y + ra.height - (rb.y + rb.height) < 20, `${label} 返信: 左下のまま`);
      await p.close();

      // タイムライン: 今までどおり左下
      h.setFixture({ theme: 'dark', tweets: [Object.assign({}, FOCAL, { reply: false }), ...OTHERS], newX });
      const t = await h.ctx.newPage();
      await t.setViewportSize({ width: 1280, height: 900 });
      await t.goto('https://x.com/home');
      await t.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);
      const a0 = t.locator('article >> nth=0');
      await a0.hover();
      const tb = await a0.locator(':scope > .sf-menu-btn').boundingBox();
      const ta = await a0.boundingBox();
      assert.ok(tb.x - ta.x < 40 && ta.y + ta.height - (tb.y + tb.height) < 20, `${label} タイムライン: 左下のまま ${JSON.stringify({ tb, ta })}`);
      await t.close();
      console.log(`${label}: 詳細画面は日時の行の右端・タイムラインと返信は左下`);
    }
    console.log('OK: 開いた投稿（詳細画面）でも、傘のボタンが返信の欄に重ならない');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
