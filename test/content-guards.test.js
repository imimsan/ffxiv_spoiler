// 押しまちがい・押しっぱなし・X の描き直しで、隠したものが見えたり、押せるものがなくなったりしないこと
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');

test.afterEach(closeAll);

const ALL_MEDIA = { level: 5, levelChosen: true };
const photoPost = { id: '1', handle: 'user_a', name: 'A', text: '朝の空', media: '#3a6ea5, #c0d6df' };
const wordPost = { id: '2', handle: 'user_b', name: 'B', text: 'ヴァルドの話' };
const article = (h, i = 0) => h.w.document.querySelectorAll('article')[i];
const find = (root, label) => [...root.querySelectorAll('button')].find((b) => b.textContent === label);
// 本物のクリックと同じ形（detail は何回目のクリックか。1 回目は 1、ダブルクリックの 2 回目は 2）
const click = (h, el, detail = 1) => el.dispatchEvent(new h.w.MouseEvent('click', { bubbles: true, cancelable: true, detail }));

test('残りの秒数は、見ているあいだに減っていく', async () => {
  const h = await open({ posts: [wordPost] });
  await sleep(300);
  click(h, find(article(h), '5 秒だけ見る'));
  const left = () => Number(article(h).querySelector('.sf-revealbar .sf-count').textContent);
  assert.equal(left(), 5);
  await sleep(2600);
  assert.ok(left() <= 3 && left() >= 2, `2.6 秒後の表示は ${left()}`);
});

test('「5 秒だけ見る」のダブルクリックで、2 回目が「このまま表示」に当たらない', async () => {
  const h = await open({ posts: [wordPost] });
  await sleep(300);
  click(h, find(article(h), '5 秒だけ見る'), 1);
  const keep = find(article(h), 'このまま表示');
  assert.ok(keep, '同じ場所に「このまま表示」が出る');
  click(h, keep, 2);
  await sleep(5300);
  assert.equal(article(h).dataset.sfAction, 'hide', '5 秒たったら隠れる');
});

test('5 秒が切れた直後のクリックは、入れ替わった「表示する」に当たらない', async () => {
  const h = await open({ posts: [wordPost] });
  await sleep(300);
  click(h, find(article(h), '5 秒だけ見る'));
  for (let i = 0; i < 700 && article(h).dataset.sfAction !== 'hide'; i++) await sleep(10);
  click(h, find(article(h), '表示する'));
  assert.equal(article(h).dataset.sfAction, 'hide', '直後のクリックは受け取らない');
  await sleep(450);
  click(h, find(article(h), '表示する'));
  assert.equal(article(h).dataset.sfAction, 'show', '落ち着いたあとの 1 回で開く');
});

test('Enter を押しつづけても、自動の繰り返しではボタンを押さない', async () => {
  const h = await open({ posts: [wordPost, photoPost] });
  await sleep(300);
  const key = (el, repeat) => {
    const ev = new h.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat });
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  const umbrella = article(h, 1).querySelector('.sf-menu-btn');
  click(h, umbrella);
  // カバーのボタン・傘のボタン（続けて押すと、開いたメニューの 1 つ目まで押してしまう）・メニューの項目
  for (const b of [find(article(h), '5 秒だけ見る'), umbrella, h.w.document.querySelector('.sf-menu button')]) {
    assert.equal(key(b, false), false, `${b.textContent}: 1 回目はそのまま押せる`);
    assert.equal(key(b, true), true, `${b.textContent}: 繰り返しは止める`);
  }
});

test('X が画像の要素を作り直しても・自分のカバーだけが外れても、画像の中のボタンが戻る', async () => {
  const h = await open({ posts: [photoPost], settings: ALL_MEDIA });
  await sleep(300);
  assert.ok(find(article(h), '5 秒だけ見る'));
  const media = article(h).querySelector('[data-testid="tweetPhoto"]');
  const fresh = media.cloneNode(true); // X の作り直し: カバーのない新しい要素に替わる
  fresh.querySelectorAll('.sf-mcover').forEach((n) => n.remove());
  media.replaceWith(fresh);
  await sleep(100);
  assert.ok(find(article(h), '5 秒だけ見る'), '作り直したあと');
  article(h).querySelector('.sf-mcover').remove();
  article(h).dispatchEvent(new h.w.Event('pointerover', { bubbles: true }));
  assert.ok(find(article(h), '5 秒だけ見る'), 'カバーだけが外れて、カーソルが来たあと');
});

test('カバーをかけた画像の代わりの文は、読み上げに残さず、開いたら元に戻す', async () => {
  const h = await open({ posts: [photoPost], settings: { level: 0, levelChosen: true } });
  await sleep(300);
  const media = article(h).querySelector('[data-testid="tweetPhoto"]');
  media.setAttribute('aria-label', 'だいじな場面の絵');
  await h.w.chrome.storage.local.set({ settings: ALL_MEDIA });
  await sleep(300);
  assert.equal(article(h).dataset.sfAction, 'blurMedia');
  assert.doesNotMatch(media.getAttribute('aria-label'), /だいじな場面/);
  click(h, find(article(h), '表示する'));
  assert.equal(media.getAttribute('aria-label'), 'だいじな場面の絵');
});

test('時計が 1 ミリ秒進むあいだに時刻がきても、閉じた傘はひらく', async () => {
  const offUntil = Date.now() + 1500;
  const h = await open({ posts: [wordPost], settings: { level: 0, levelChosen: true, lastLevel: 3, offAt: Date.now(), offUntil } });
  const real = h.w.Date.now.bind(h.w.Date);
  let n = 0;
  // タイマーが 1 ミリ秒だけ早く動いた: 1 回目に読んだ時計は「あと 1 ミリ秒」、2 回目からは「ちょうど」
  h.w.Date.now = () => (real() < offUntil - 40 ? real() : n++ === 0 ? offUntil - 1 : Math.max(real(), offUntil));
  await sleep(Math.max(0, offUntil - Date.now()) + 1200);
  assert.equal(article(h).dataset.sfAction, 'hide');
});

test('語で隠れていた投稿を開いて「ネタバレが見えた」を押したあとは、「もう隠さない」が出る（前の理由を引きずらない）', async () => {
  const h = await open({ posts: [wordPost] });
  await sleep(300);
  click(h, find(article(h), '表示する'));
  const bar = () => article(h).querySelector('.sf-revealbar').textContent;
  assert.match(bar(), /この語を外す/);
  click(h, article(h).querySelector('.sf-menu-btn'));
  click(h, [...h.w.document.querySelectorAll('.sf-menu button')].find((b) => /ネタバレが見えた/.test(b.textContent)));
  await sleep(500);
  assert.equal(article(h).dataset.sfAction, 'hide');
  click(h, find(article(h), '表示する'));
  assert.match(bar(), /もう隠さない/);
  assert.doesNotMatch(bar(), /この語を外す/);
  // 取り消したら、押す前（語で隠れていて、開いた投稿）に戻る
  click(h, find(h.w.document.querySelector('.sf-toast'), '取り消す'));
  await sleep(300);
  assert.match(bar(), /この語を外す/);
  assert.doesNotMatch(bar(), /もう隠さない/);
});
