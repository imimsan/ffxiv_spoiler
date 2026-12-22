// X 上で隠した投稿のボタン: 見る前は「5 秒だけ見る」「表示する」だけ。「表示する」は右端で、開いたあとの「隠す」と同じ場所にある。
// 「この語は間違い（みんなに報告）」は、見たあと（表示した・5 秒見た・5 秒見て隠し直した）に出す。
// 名前のうしろの札（自分だけ・みんなに報告）で、押した結果がだれに届くかを言う。
// 押してもこのパソコンに回数が残るだけの「隠しすぎ（記録だけ）」は、いったん出さない（2026-12-21）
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
const PEEK = '5 秒だけ見る';
const SHOW = '表示する';

test('見る前は「5 秒だけ見る」「表示する」だけ', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const ph = hiddenPost(h.w.document).querySelector('.sf-ph');
  assert.deepEqual(labels(ph), [PEEK, SHOW]);
});

test('「表示する」のあと、帯の 1 段目に「隠す」、2 段目に「この語を外す」「この語は間違い」が札つきで出る', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, '表示する');
  await sleep(50);
  const bar = art.querySelector('.sf-revealbar');
  assert.ok(bar);
  assert.deepEqual(labels(bar), ['隠す', KNOWN, WRONG]);
  assert.deepEqual(labels(bar.querySelector('.sf-ph-actions')), ['隠す']);
  assert.deepEqual(labels(bar.querySelector('.sf-fix')), [KNOWN, WRONG], 'まちがいを直すボタンは 2 段目');
  // 札は名前と別の要素（軽く描く）。説明はカーソルを合わせたとき用の属性と、読み上げ用の属性の両方に入れる
  for (const b of bar.querySelectorAll('.sf-fix button')) {
    assert.ok(b.dataset.sfTip, `${b.textContent}: 説明がある`);
    assert.equal(b.getAttribute('aria-description'), b.dataset.sfTip);
  }
  // 「隠す」は見れば分かるので、説明は読み上げにだけ渡す（吹き出しを出さない）
  const hide = bar.querySelector('.sf-ph-actions button');
  assert.ok(hide.getAttribute('aria-description'));
  assert.equal(hide.dataset.sfTip, undefined);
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
  assert.deepEqual(labels(ph), [PEEK, SHOW, KNOWN, WRONG]);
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
  assert.deepEqual(labels(art.querySelector('.sf-revealbar')), ['隠す', KNOWN, WRONG]);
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

test('「隠しすぎ（みんなに報告）」と「もう隠さない」も、取り消せる', async () => {
  const SF = require('./load-shared.js');
  const h = await open({
    posts: [
      { id: '11', handle: 'user_a', name: 'A', text: 'みんなが見えたと言った投稿' },
      { id: '12', handle: 'user_b', name: 'B', text: '自分で隠した投稿' },
    ],
    saved: { shared: { version: 1, spoiler: SF.encode([]), related: SF.encode([]), authors: SF.encode([]), posts: SF.encode(['11']) }, manualHidden: ['12'] },
  });
  await sleep(600);
  const [all, mine] = h.w.document.querySelectorAll('article');
  const OVER = '隠しすぎ（みんなに報告）';
  const toast = () => h.w.document.querySelector('.sf-toast');
  // 開いて見たあとに報告 → 取り消すと、報告を取り下げて、ボタンが戻る（開いたまま）
  press(all, SHOW);
  await sleep(50);
  press(all, OVER);
  await sleep(50);
  assert.equal(h.counts.messages.reportPostWrong, 1);
  assert.ok(!labels(all).includes(OVER));
  assert.deepEqual(labels(toast()), ['取り消す']);
  press(toast(), '取り消す');
  await sleep(50);
  assert.equal(h.counts.messages.undoPostWrong, 1);
  assert.deepEqual(labels(all.querySelector('.sf-revealbar')), ['隠す', OVER]);
  // 「もう隠さない」→ 取り消すと、また隠れて、みんなへの報告も出し直す
  press(mine, SHOW);
  await sleep(50);
  press(mine, 'もう隠さない');
  await sleep(50);
  assert.equal(h.counts.messages.unhidePost, 1);
  assert.deepEqual(labels(toast()), ['取り消す']);
  press(toast(), '取り消す');
  await sleep(50);
  assert.equal(h.counts.messages.hidePost, 1);
  assert.equal(mine.dataset.sfAction, 'hide');
  assert.deepEqual(labels(mine.querySelector('.sf-ph')), [PEEK, SHOW]);
});

test('5 秒だけ見て隠し直したあとの報告は、取り消すと、開く前（カバー）に戻る', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  press(art, PEEK);
  await sleep(5400);
  assert.equal(art.dataset.sfAction, 'hide');
  press(art, WRONG);
  await sleep(50);
  assert.equal(art.dataset.sfAction, 'show');
  press(h.w.document.querySelector('.sf-toast'), '取り消す');
  await sleep(50);
  assert.equal(art.dataset.sfAction, 'hide');
  assert.deepEqual(labels(art.querySelector('.sf-ph')), [PEEK, SHOW, KNOWN, WRONG]);
});

test('ダブルクリックの 2 回目は受け取らない（「5 秒だけ見る」が「このまま表示」に、X の投稿を開く操作にならない）', async () => {
  const h = await open({ n: 6 });
  await sleep(600);
  const art = hiddenPost(h.w.document);
  let reached = 0;
  art.addEventListener('click', () => reached++);
  // detail: 続けて押した回数（ブラウザーが数える）
  const click = (el, detail) => el.dispatchEvent(new h.w.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  const find = (label) => [...art.querySelectorAll('button')].find((b) => b.textContent === label);
  click(find(PEEK), 1);
  click(find('このまま表示'), 2);
  click(art.querySelector('.text'), 3);
  assert.ok(find('いま隠す'), '5 秒だけ見ているまま');
  assert.equal(reached, 0, 'X には届かない');
  click(find('このまま表示'), 1);
  assert.ok(find('隠す'), '押し直せば、すぐ効く');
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
  assert.deepEqual(labels(art.querySelector('.sf-ph')), [PEEK, SHOW]);
});

test('投稿の傘のボタンを押すとメニューが開き、X の投稿を開く処理には届かない', async () => {
  const h = await open({ n: 6 });
  const shown = () => h.w.document.querySelector('[data-sf-action="show"]');
  for (let t = 0; t < 100 && !shown(); t++) await sleep(50);
  const art = shown();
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
