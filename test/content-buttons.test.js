// X 上で隠した投稿のボタン: 見る前は「表示する」「5 秒だけ見る」だけ。
// 「この語は間違い（みんなに報告）」は、見たあと（表示した・5 秒見た・5 秒見て隠し直した）に出す。
// 名前のうしろの札（自分だけ・みんなに報告）で、押した結果がだれに届くかを言う。
// 押してもこの端末に回数が残るだけの「隠しすぎ（記録だけ）」は、いったん出さない（2026-12-21）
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
const KNOWN = 'この語を外す（自分だけ）';
const WRONG = 'この語は間違い（みんなに報告）';

test('見る前は「表示する」「5 秒だけ見る」だけ', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const ph = hiddenPost(h.w.document).querySelector('.sf-ph');
  assert.deepEqual(labels(ph), ['表示する', '5 秒だけ見る']);
});

test('「表示する」のあと、帯に「この語を外す」「この語は間違い」「隠す」が札つきで出る', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, '表示する');
  await sleep(50);
  const bar = art.querySelector('.sf-revealbar');
  assert.ok(bar);
  assert.deepEqual(labels(bar), [KNOWN, WRONG, '隠す']);
  // 札は名前と別の要素（軽く描く）。説明はカーソルを合わせたとき用の属性と、読み上げ用の属性の両方に入れる
  for (const b of bar.querySelectorAll('button')) {
    assert.ok(b.dataset.sfTip, `${b.textContent}: 説明がある`);
    assert.equal(b.getAttribute('aria-description'), b.dataset.sfTip);
  }
  assert.equal(bar.querySelector('button .sf-tag').textContent, '（自分だけ）');
});

test('「5 秒だけ見る」のあいだと、隠し直したあとも、「この語は間違い」が出る', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, '5 秒だけ見る');
  await sleep(50);
  const l = labels(art.querySelector('.sf-revealbar'));
  assert.ok(l.includes(WRONG), l.join(','));
  await sleep(5300); // 5 秒たって隠し直す
  const ph = art.querySelector('.sf-ph');
  assert.ok(ph, '隠し直した');
  assert.deepEqual(labels(ph), ['表示する', '5 秒だけ見る', WRONG]);
});

test('「この語は間違い」は、確認の窓を出さずにすぐ効き、「取り消す」で元に戻る', async () => {
  const h = await open({ n: 6 });
  h.w.confirm = () => assert.fail('ブラウザーの確認の窓は使わない');
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, '表示する');
  await sleep(50);
  press(art, WRONG);
  await sleep(50);
  assert.equal(h.counts.messages.reportWrong, 1);
  assert.ok(!labels(art).includes(WRONG), labels(art).join(','));
  // 8 秒のあいだは取り消せる。取り消すと、帯のボタンも戻る
  const t = h.w.document.querySelector('.sf-toast');
  assert.deepEqual(labels(t), ['取り消す']);
  press(t, '取り消す');
  await sleep(50);
  assert.equal(h.counts.messages.undoWrong, 1);
  assert.deepEqual(labels(art.querySelector('.sf-revealbar')), [KNOWN, WRONG, '隠す']);
  assert.match(h.w.document.querySelector('.sf-toast').textContent, /取り消しました/);
});

test('「この語を外す」も「ネタバレが見えた」も、取り消せる', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, '表示する');
  await sleep(50);
  press(art, KNOWN);
  await sleep(50);
  assert.ok(!labels(art).includes(KNOWN));
  press(h.w.document.querySelector('.sf-toast'), '取り消す');
  await sleep(50);
  assert.equal(h.counts.messages.unmarkKnown, 1);
  assert.ok(labels(art).includes(KNOWN), '帯のボタンも戻る');

  h.w.document.querySelector('[data-sf-action="show"] > .sf-menu-btn').click();
  const item = [...h.w.document.querySelectorAll('.sf-menu button')].find((b) => /ネタバレが見えた/.test(b.textContent));
  item.click();
  await sleep(50);
  assert.equal(h.counts.messages.hidePost, 1);
  press(h.w.document.querySelector('.sf-toast'), '取り消す');
  await sleep(50);
  assert.equal(h.counts.messages.unhidePost, 1);
});

test('記録だけの「隠しすぎ」は出さない。報告のボタンがない理由（ネタバレ注意のタグ）でも、開いたあとに「隠す」は出る', async () => {
  const h = await open({ posts: [{ id: '2001', handle: 'tag_user', name: 'たぐ', text: 'ネタバレ注意 きょうの感想です' }] });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  assert.ok(art, 'タグで隠れる');
  press(art, '表示する');
  await sleep(50);
  const bar = art.querySelector('.sf-revealbar');
  assert.ok(bar, '開いたあとの帯がある');
  assert.deepEqual(labels(bar), ['隠す']);
  assert.ok(!h.counts.messages.reportOverhide);
  press(bar, '隠す');
  await sleep(50);
  assert.deepEqual(labels(art.querySelector('.sf-ph')), ['表示する', '5 秒だけ見る']);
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
