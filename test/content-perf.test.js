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

// 遅い PC で速くスクロールすると、判定する前に流れて消える投稿がたまる。以前は、消えた投稿を 1 件捨てるだけで 1 回の持ち時間を使ったことにしていて、
// 画面にある投稿の番がなかなか回ってこず、空白のまま残っていた
test('X 上: 判定する前に消えた投稿がたくさんたまっても、いま画面にある投稿をすぐに判定する', async () => {
  const h = await open({ n: 6 });
  const doc = h.w.document;
  // 遅い PC のまね: 時計を読むたびに 5ms 進める（1 件の判定で持ち時間の 8ms を超え、1 回に 1 件しか進まない）
  const now = h.w.performance.now.bind(h.w.performance);
  let slow = 0;
  h.w.performance.now = () => now() + (slow += 5);
  // 判定が動いた回数（描画の前と、その合間のタイマー）を数える
  let slices = 0;
  for (const name of ['requestAnimationFrame', 'setTimeout']) {
    const real = h.w[name];
    h.w[name] = (fn, ...rest) => real.call(h.w, (...a) => (slices++, fn(...a)), ...rest);
  }
  const sample = doc.querySelector('article');
  const cell = (i) => {
    const a = doc.createElement('article');
    a.setAttribute('data-testid', 'tweet');
    a.innerHTML = `<div data-testid="User-Name"><a role="link" href="/u${i}"><span>@u${i}</span></a><a href="/u${i}/status/${7000 + i}"><time>1分</time></a></div><div data-testid="tweetText">ヴァルドの話 ${i}</div>`;
    return a;
  };
  const list = sample.parentElement.parentElement;
  const gone = Array.from({ length: 200 }, (_, i) => cell(i));
  list.append(...gone);
  gone.forEach((a) => a.remove());
  const here = Array.from({ length: 5 }, (_, i) => cell(1000 + i));
  list.append(...here);
  for (let t = 0; t < 100 && here.some((a) => !a.dataset.sfDone); t++) await sleep(20);
  assert.ok(here.every((a) => a.dataset.sfAction === 'hide'), `画面にある 5 件のうち ${here.filter((a) => a.dataset.sfDone).length} 件しか判定していない（${slices} 回動いた）`);
  assert.ok(slices <= 20, `画面にある 5 件の判定までに ${slices} 回動いた（消えた投稿に手間を取られている）`);
  h.close();
});
