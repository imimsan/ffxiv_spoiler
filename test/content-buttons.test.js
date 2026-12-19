// X 上で隠した投稿のボタン: 見る前は「表示する」「5 秒だけ見る」だけ。
// 「隠す必要なかった」「間違った語」は、見たあと（表示した・5 秒見た・5 秒見て隠し直した）に出す。
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');

test.afterEach(closeAll);

const labels = (root) => [...root.querySelectorAll('button')].map((b) => b.textContent);
const hiddenPost = (doc) => doc.querySelector('[data-sf-action="hide"]');
const press = (root, label) => {
  const b = [...root.querySelectorAll('button')].find((x) => x.textContent === label);
  assert.ok(b, `「${label}」がある`);
  b.click();
};

test('見る前は「表示する」「5 秒だけ見る」だけ', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const ph = hiddenPost(h.w.document).querySelector(':scope > .sf-ph');
  assert.deepEqual(labels(ph), ['表示する', '5 秒だけ見る']);
});

test('「表示する」のあと、帯に「隠す必要なかった」「間違った語」が出る', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, '表示する');
  await sleep(50);
  const bar = art.querySelector(':scope > .sf-revealbar');
  assert.ok(bar);
  const l = labels(bar);
  assert.ok(l.includes('隠す必要なかった'), l.join(','));
  assert.ok(l.includes('間違った語'), l.join(','));
});

test('「5 秒だけ見る」のあいだと、隠し直したあとも、報告のボタンが出る', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, '5 秒だけ見る');
  await sleep(50);
  const l = labels(art.querySelector(':scope > .sf-revealbar'));
  assert.ok(l.includes('隠す必要なかった') && l.includes('間違った語'), l.join(','));
  await sleep(5300); // 5 秒たって隠し直す
  const ph = art.querySelector(':scope > .sf-ph');
  assert.ok(ph, '隠し直した');
  assert.deepEqual(labels(ph), ['表示する', '5 秒だけ見る', '隠す必要なかった', '間違った語']);
});

test('報告したら、報告のボタンは消える', async () => {
  const h = await open({ n: 6 });
  h.w.confirm = () => true;
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, '表示する');
  await sleep(50);
  press(art, '間違った語');
  await sleep(50);
  assert.equal(h.counts.messages.reportWrong, 1);
  const l = labels(art);
  assert.ok(!l.includes('隠す必要なかった') && !l.includes('間違った語'), l.join(','));
});

test('投稿の傘のボタンを押すとメニューが開き、X の投稿を開く処理には届かない', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = h.w.document.querySelector('[data-sf-action="show"]');
  const btn = art.querySelector(':scope > .sf-menu-btn');
  assert.ok(btn, '傘のボタンがある');
  let reached = 0;
  art.addEventListener('click', () => reached++);
  btn.click();
  // メニューは投稿の中ではなく、ページのいちばん上に出す（次の投稿の下に隠れて崩れないように）
  const m = h.w.document.documentElement.querySelector(':scope > .sf-menu');
  assert.ok(m, 'メニューが開く');
  assert.ok(!art.querySelector('.sf-menu'), '投稿の中には置かない');
  assert.ok(m.style.top && m.style.left, '画面に対する位置で出す');
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  assert.equal(reached, 0, '投稿のクリックには届かない');
  btn.click();
  assert.ok(!h.w.document.querySelector('.sf-menu'), 'もう一度押すと閉じる');
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
});
