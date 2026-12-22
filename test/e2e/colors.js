// 色「ライト」「ダーク」は X のテーマに合わせず固定する（2026-12-20 の決定）。
// 前は X のテーマに合わせていて、X がダーク表示だとライトとダークで帯が同じに見えた。
//   - ライト: X がライト・ダークブルー・ブラックのどれでも、隠した投稿の案内（帯）は明るい
//   - ダーク: どれでも暗い
//   - パステルブルー・ピンクは今までどおり（どれでも淡い色）
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const TWEETS = [{ id: '701', handle: 'a_user', name: 'だれか', text: 'テストカクシゴ のところ' }];
const lum = (rgb) => {
  const [r, g, b] = rgb.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};

(async () => {
  const h = await launch();
  try {
    await h.setLevel(3);
    await h.sw.evaluate(async () => {
      await chrome.storage.local.set({ myWords: SF.encode([{ v: SF.normalize('テストカクシゴ'), raw: 'テストカクシゴ', kind: 'spoiler', t: Date.now() }]) });
    });
    const seen = {};
    for (const palette of ['light', 'dark', 'blue']) {
      await h.sw.evaluate(async (p) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: Object.assign({}, settings, { palette: p }) });
      }, palette);
      for (const theme of ['light', 'dim', 'dark']) {
        h.setFixture({ theme, tweets: TWEETS });
        const p = await h.ctx.newPage();
        await p.goto('https://x.com/home');
        await p.waitForSelector('.sf-ph');
        await p.waitForFunction((t) => document.documentElement.dataset.sfTheme === t, theme);
        const bg = await p.$eval('.sf-ph', (e) => getComputedStyle(e).backgroundColor);
        const fg = await p.$eval('.sf-ph', (e) => getComputedStyle(e).color);
        seen[`${palette}/${theme}`] = bg;
        if (palette === 'light') assert.ok(lum(bg) > 0.8 && lum(fg) < 0.4, `ライト × X ${theme}: 明るい帯に暗い文字（${bg} / ${fg}）`);
        if (palette === 'dark') assert.ok(lum(bg) < 0.2 && lum(fg) > 0.7, `ダーク × X ${theme}: 暗い帯に明るい文字（${bg} / ${fg}）`);
        if (palette === 'blue') assert.ok(lum(bg) > 0.8, `パステルブルー × X ${theme}: 淡い帯（${bg}）`);
        await p.close();
      }
    }
    for (const theme of ['light', 'dim', 'dark']) {
      assert.notEqual(seen[`light/${theme}`], seen[`dark/${theme}`], `X ${theme}: ライトとダークで帯の色が違う`);
    }
    console.log('OK: 色のライト・ダークは X のテーマに合わせず固定（9 通り）', JSON.stringify(seen));
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
