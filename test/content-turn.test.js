// 時間がきたら、開いたままの X の画面が自分で守り始めるか（再読み込み・ポップアップの操作なしで）
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');

test.after(closeAll);

const posts = [
  { id: '1', handle: 'user_a', name: 'A', text: '新ジョブ楽しい #FF14' },
  { id: '2', handle: 'user_b', name: 'B', text: '今日のお昼はオムライス' },
];
const state = (h) => [...h.w.document.querySelectorAll('article')].map((a) => a.dataset.sfAction || '(まだ)');
const toast = (h) => (h.w.document.querySelector('.sf-toast') || {}).textContent || '';
const hide = (h, hidden) => {
  Object.defineProperty(h.w.document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(h.w.document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  h.w.document.dispatchEvent(new h.w.Event('visibilitychange'));
};
const closed = (ms) => ({ level: 0, levelChosen: true, lastLevel: 3, offAt: Date.now(), offUntil: Date.now() + ms });

test('時間を決めて閉じた傘は、開いたままの画面でも、時間がくるとひらく', async () => {
  const h = await open({ posts, settings: closed(900) });
  await sleep(500);
  assert.deepEqual(state(h), ['show', 'show'], '閉じているあいだは隠さない');
  await sleep(900);
  assert.deepEqual(state(h), ['hide', 'show']);
  assert.match(toast(h), /時間になったので、傘をひらきました（ふつう）/);
  assert.equal(h.counts.storageWrites, 0, '画面からは設定を書き換えない');
});

test('隠れているタブでもひらき、知らせるのは画面に戻ってから', async () => {
  const h = await open({ posts, settings: closed(700) });
  await sleep(300);
  hide(h, true);
  await sleep(800);
  assert.equal(toast(h), '');
  hide(h, false);
  await sleep(300);
  assert.deepEqual(state(h), ['hide', 'show']);
  assert.match(toast(h), /傘をひらきました/);
});

test('保存を読めなくなったタブ（拡張機能の更新のあとなど）でも、時間がくればひらく', async () => {
  let gone = false;
  const h = await open({
    posts,
    settings: closed(800),
    get: async (keys, real) => {
      if (gone) throw new Error('Extension context invalidated.');
      return real(keys);
    },
  });
  await sleep(300);
  gone = true;
  await sleep(1000);
  assert.deepEqual(state(h), ['hide', 'show']);
});
