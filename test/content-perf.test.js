// X 上の content.js が、自分で書き換えた DOM や自分の保存に反応して動き続けないか（重くならないか）を確かめる。
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');

test.afterEach(closeAll);

test('X 上: 読み込みが落ち着いたあとは、何もしなければ判定し直さない（自分の書き換えで動き続けない）', async () => {
  const h = await open();
  const doc = h.w.document;
  // 初回の判定が終わるまで待つ（遅い機械では最初の読み込みに時間がかかるので、最長 20 秒）
  for (let t = 0; t < 200 && doc.querySelectorAll('[data-sf-done]').length < 60; t++) await sleep(100);
  await sleep(4000); // FF14 勢の記録（2 秒ぶんまとめて送る）が落ち着くまで
  assert.ok(doc.querySelectorAll('[data-sf-done]').length >= 60, '全部の投稿を判定している');
  assert.ok(doc.querySelectorAll('[data-sf-action="hide"]').length > 0, '確定語の投稿を隠している');
  const before = h.calls.extract;
  await sleep(1500);
  assert.equal(h.calls.extract - before, 0, `何もしていないのに ${h.calls.extract - before} 回判定した`);
  h.close();
});

test('X 上: 「FF14 勢」の記録が増えても、毎回すべての投稿を作り直さない', async () => {
  const h = await open();
  // 記録は 2 秒ぶんまとめて送るので、保存は数回。遅い機械では最初の判定に時間がかかるので、届くまで待つ
  for (let t = 0; t < 150 && !h.counts.messages.relatedPosts; t++) await sleep(100);
  await sleep(2500);
  assert.ok(h.counts.messages.relatedPosts >= 1 && h.counts.messages.relatedPosts <= 3, `記録を ${h.counts.messages.relatedPosts} 回送った`);
  assert.ok(!h.counts.messages.relatedPost, '1 件ずつは送らない');
  assert.ok(h.counts.storageWrites >= 1, `記録を ${h.counts.storageWrites} 回保存した`);
  // 初回の判定 60 件と、自動で FF14 勢になった 4 人の投稿 20 件だけを判定し直す（以前は全部の投稿を毎回作り直して 240 回）
  assert.ok(h.calls.extract <= 60 + 20 + 5, `判定を ${h.calls.extract} 回した（投稿 60 件）`);
  h.close();
});

test('X 上: 「5 秒だけ見る」の数字が変わっても、投稿を判定し直さない', async () => {
  const h = await open({ n: 6 });
  await sleep(800);
  const doc = h.w.document;
  const art = doc.querySelector('[data-sf-action="hide"]');
  assert.ok(art);
  const peekBtn = [...art.querySelectorAll('button')].find((b) => b.textContent === '5 秒だけ見る');
  assert.ok(peekBtn);
  peekBtn.click();
  await sleep(300);
  const bar = art.querySelector('.sf-revealbar');
  assert.ok(bar, '帯が出る');
  assert.equal(art.dataset.sfBar, '1', '帯がある印を付ける（CSS で折り返す）');
  const before = h.calls.extract;
  await sleep(1600); // 数字が 1〜2 回変わる
  assert.equal(h.calls.extract - before, 0, `数字が変わるたびに ${h.calls.extract - before} 回判定した`);
  h.close();
});
