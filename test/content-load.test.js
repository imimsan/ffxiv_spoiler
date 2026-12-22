// 保存した設定が読めないときの試験。判定前の投稿は描かないので、読めないまま止まると、X の投稿がずっと見えなくなる
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');
const SF = require('./load-shared.js');

test.after(closeAll);

const posts = [
  { id: '1', handle: 'user_a', name: 'A', text: '新ジョブ楽しい #FF14' },
  { id: '2', handle: 'user_b', name: 'B', text: '今日のお昼はオムライス' },
];
const state = (h) => [...h.w.document.querySelectorAll('article')].map((a) => a.dataset.sfAction || '(まだ)');
const until = async (fn, ms) => {
  const end = Date.now() + ms;
  while (!fn() && Date.now() < end) await sleep(50);
};
const quiet = (h) => (h.w.console.warn = () => {});

test('設定が読めない・返事がない・壊れているときも、同梱の初期値で判定が始まる', async () => {
  const cases = {
    読めない: { get: async () => { throw new Error('storage'); } },
    返事がない: { get: () => new Promise(() => {}) },
    壊れている: { saved: { myWords: SF.encode({ not: 'a list' }) } },
  };
  await Promise.all(
    Object.entries(cases).map(async ([name, opt]) => {
      const h = await open({ posts, ...opt });
      quiet(h);
      await until(() => !state(h).includes('(まだ)'), 6000);
      assert.deepEqual(state(h), ['hide', 'show'], name);
    })
  );
});

test('読めるようになったら、自分の設定に戻る', async () => {
  let broken = true;
  const h = await open({
    posts,
    settings: { level: 0, levelChosen: true },
    get: async (keys, real) => {
      if (broken) throw new Error('storage');
      return real(keys);
    },
  });
  quiet(h);
  await until(() => !state(h).includes('(まだ)'), 2000);
  assert.deepEqual(state(h), ['hide', 'show'], '読めないあいだは隠す側に倒す');
  broken = false;
  await until(() => state(h)[0] === 'show', 7000);
  assert.deepEqual(state(h), ['show', 'show'], '自分で選んだ「オフ」に戻る');
});
