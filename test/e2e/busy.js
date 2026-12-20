// X が毎フレーム重いとき（動画の再生中など）でも、登録した直後に隠れることを確かめる。
// 2026-12-20 の報告「FF14 勢に登録しても隠れない」「キーワード登録してもかからない（いまはいける）」:
// 判定の 1 フレームあたりの持ち時間（8ms）をフレームの始まりから数えていたため、X の処理で 8ms を
// 使い切ったフレームでは 1 件も判定せずに次へ回し続け、重い間ずっと隠れなかった。
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const TWEETS = [
  { id: '601', handle: 'video_user', name: 'どうが', text: '音声認識ソフトを公開しました', media: '#222, #555' },
  { id: '602', handle: 'other_one', name: 'ほか', text: 'テストバクダン が出てきた' },
  { id: '603', handle: 'third_one', name: 'さんにんめ', text: '晴れ' },
];

(async () => {
  const h = await launch();
  try {
    for (const newX of [true, false]) {
      await h.setLevel(3);
      await h.sw.evaluate(() => chrome.storage.local.remove(['myWords', 'manualAuthors', 'pending']));
      h.setFixture({ theme: 'dark', tweets: TWEETS, newX });
      const p = await h.ctx.newPage();
      await p.goto('https://x.com/home');
      await p.waitForFunction(() => document.querySelectorAll('article[data-sf-done]').length === 3);
      // X の代わりに、毎フレーム 14ms ふさがる処理を回す（動画の再生中のような重さ）
      await p.evaluate(() => {
        const spin = () => {
          const t = performance.now();
          while (performance.now() - t < 14);
          requestAnimationFrame(spin);
        };
        requestAnimationFrame(spin);
      });
      const label = newX ? '新しい X' : '旧 X';
      // 1. 傘のメニューから FF14 勢に登録 → 1.5 秒以内に隠れる
      const first = p.locator('article >> nth=0');
      await first.hover();
      await first.locator('.sf-menu-btn').click();
      await p.click('.sf-menu >> text=@video_user を FF14 勢に登録');
      await p.waitForFunction(() => document.querySelectorAll('article')[0].dataset.sfAction === 'hide', null, { timeout: 1500 })
        .catch(() => assert.fail(`${label}: 重い間に FF14 勢に登録しても隠れない`));
      // 2. ポップアップと同じ経路で語を登録（保存 → 各タブへ届く）→ 1.5 秒以内に隠れる
      await h.sw.evaluate(async () => {
        await chrome.storage.local.set({ myWords: SF.encode([{ v: SF.normalize('テストバクダン'), raw: 'テストバクダン', kind: 'spoiler', t: Date.now() }]) });
      });
      await p.waitForFunction(() => [...document.querySelectorAll('article[data-sf-done]')].filter((a) => !a.parentElement.closest('article'))[1].dataset.sfAction === 'hide', null, { timeout: 1500 })
        .catch(() => assert.fail(`${label}: 重い間に語を登録しても隠れない`));
      console.log(`${label}: 重い間も、FF14 勢の登録・語の登録ですぐ隠れる`);
      await p.close();
    }
    console.log('OK: X が重いときも、登録した直後に隠れる');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
