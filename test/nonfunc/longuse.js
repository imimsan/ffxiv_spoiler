// 非機能: 長く使ったとき。保存データが際限なく増えず、同時に来た書き込みを取りこぼさないこと（仕様 2.23）。
//   1. FF14 勢の自動判定のための記録（authorStats）: 5000 人ぶん来ても 3000 人まで。候補になった人（3 件）は残す
//   2. 「クリアしたら読む」: 20 のタブから同時に来ても取りこぼさない。300 件まで
//   3. 全部を合わせた保存の大きさ: 1 MB 未満
// 本番には送らない（API はすべて 503）。
//   node test/nonfunc/longuse.js
const assert = require('node:assert/strict');
const { launch } = require('../e2e/harness.js');

(async () => {
  const h = await launch();
  try {
    const pop = await h.ctx.newPage();
    await pop.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
    const send = (msgs) => pop.evaluate((ms) => Promise.all(ms.map((m) => chrome.runtime.sendMessage(m))), msgs);

    // 1. 候補になる 50 人（3 件ずつ）が先、そのあと 1 件だけの 5000 人
    const first = [];
    for (let i = 0; i < 50; i++) for (let k = 0; k < 3; k++) first.push({ type: 'relatedPost', handle: `cand_${i}`, id: `${i}${k}` });
    await send(first);
    await pop.waitForTimeout(3600);
    for (let start = 0; start < 5000; start += 500) {
      const batch = [];
      for (let i = start; i < start + 500; i++) batch.push({ type: 'relatedPost', handle: `once_${i}`, id: String(900000 + i) });
      await send(batch);
    }
    await pop.waitForTimeout(3600);
    const stats = (await h.storage()).authorStats || {};
    const n = Object.keys(stats).length;
    const cands = Object.keys(stats).filter((k) => k.startsWith('cand_') && stats[k].length === 3).length;
    console.log(`自動判定の記録: ${n} 人（候補 ${cands} 人が残る）`);
    assert.ok(n <= 3000, '3000 人まで');
    assert.equal(cands, 50, '候補になった人は外さない');
    assert.ok(Object.keys(stats).includes('once_4999'), '新しい人は記録する');

    // 2. 20 のタブから同時に 10 件ずつ
    const items = [];
    for (let t = 0; t < 20; t++) {
      const list = [];
      for (let k = 0; k < 10; k++) list.push({ id: String(1000 + t * 10 + k), h: `user_${t}`, r: 'word' });
      items.push({ type: 'readLater', items: list });
    }
    await send(items);
    const all = async () => {
      const { readLater, readLaterOld } = await h.storage();
      return (readLater || []).concat(readLaterOld || []);
    };
    const later = await all();
    console.log(`クリアしたら読む: ${later.length} 件（200 件送った）`);
    assert.equal(later.length, 200, '同時に来ても取りこぼさない');
    // 33 日のあいだ、毎日たくさん隠れたとき
    await send(Array.from({ length: 25 }, (_, n) => ({ type: 'readLater', items: Array.from({ length: 100 }, (_, k) => ({ id: String(5000 + n * 100 + k), h: 'more', r: 'word' })) })));
    const full = await all();
    assert.ok(full.length <= 2000 && full.length > 1890, `2,000 件まで（${full.length} 件）`);

    // 3. 保存の大きさ
    const bytes = await h.sw.evaluate(() => chrome.storage.local.getBytesInUse(null));
    console.log(`保存の大きさ: ${(bytes / 1024).toFixed(1)} KB`);
    assert.ok(bytes < 1024 * 1024, '1 MB 未満');
    console.log('OK: 長く使ったとき（保存が増え続けない・同時の書き込みを取りこぼさない）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
