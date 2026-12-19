// X 上の content.js が、自分で書き換えた DOM や自分の保存に反応して動き続けないか（重くならないか）を確かめる。
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');

test.afterEach(closeAll);

test('X 上: 読み込みが落ち着いたあとは、何もしなければ判定し直さない（自分の書き換えで動き続けない）', async () => {
  const h = await open();
  await sleep(1500); // 初回の判定と、FF14 勢の記録（authorStats の保存）が落ち着くまで
  const doc = h.w.document;
  assert.ok(doc.querySelectorAll('[data-sf-done]').length >= 60, '全部の投稿を判定している');
  assert.ok(doc.querySelectorAll('[data-sf-action="hide"]').length > 0, '確定語の投稿を隠している');
  const before = h.calls.extract;
  await sleep(1500);
  assert.equal(h.calls.extract - before, 0, `何もしていないのに ${h.calls.extract - before} 回判定した`);
  h.close();
});

test('X 上: 「FF14 勢」の記録が増えても、毎回すべての投稿を作り直さない', async () => {
  const h = await open();
  await sleep(1500);
  // 初回の判定 60 件と、記録の保存で読み込み直したぶんの合計が、投稿数の数倍に収まる
  assert.ok(h.counts.storageWrites >= 3, `記録を ${h.counts.storageWrites} 回保存した`);
  assert.ok(h.calls.extract <= 60 * 3, `判定を ${h.calls.extract} 回した（投稿 60 件）`);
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
  const bar = art.querySelector(':scope > .sf-revealbar');
  assert.ok(bar, '帯が出る');
  assert.equal(art.dataset.sfBar, '1', '帯がある印を付ける（CSS で折り返す）');
  const before = h.calls.extract;
  await sleep(1600); // 数字が 1〜2 回変わる
  assert.equal(h.calls.extract - before, 0, `数字が変わるたびに ${h.calls.extract - before} 回判定した`);
  h.close();
});
