// 拡張機能を更新したときの交代の試験。開いている X のタブには、前の版のスクリプトが残っている。
// 前の版は設定も新しい語も受け取れないので、片付けて止まり、新しい版が続きを引き受ける。
// 同じ版がもう動いているときは、2 つ目は何もしない（二重に隠さない）
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll, run, hideTab } = require('./content-harness.js');
const { page } = require('./e2e/fixture.js');

test.after(closeAll);

const posts = [
  { id: '1', handle: 'user_a', name: 'A', text: 'ヴァルドのところで泣いた' },
  { id: '2', handle: 'user_b', name: 'B', text: '今日のお昼はオムライス' },
];
const covers = (h) => h.w.document.querySelectorAll('.sf-ph').length;
const actions = (h) => [...h.w.document.querySelectorAll('article')].map((a) => a.dataset.sfAction || '(まだ)');
const until = async (fn, ms) => {
  const end = Date.now() + ms;
  while (!fn() && Date.now() < end) await sleep(50);
};

test('同じ版がもう動いているタブに 2 つ目が入っても、カバーは 1 枚のまま', async () => {
  const h = await open({ posts });
  await until(() => covers(h) === 1, 5000);
  run(h.w);
  await sleep(300);
  assert.deepEqual(actions(h), ['hide', 'show']);
  assert.equal(covers(h), 1);
});

// 前の版の chrome.runtime.id は、更新のあと消える。新しい版は、新しい chrome を持って入ってくる
const update = (h) => {
  const old = h.w.chrome;
  h.w.chrome = Object.assign({}, old, { runtime: Object.assign({}, old.runtime) });
  delete old.runtime.id;
  run(h.w);
};
test('更新で前の版が切れたタブでは、前の版が片付けて、新しい版が続きを引き受ける', async () => {
  const h = await open({ posts });
  await until(() => covers(h) === 1, 5000);
  update(h);
  assert.equal(covers(h), 0, '前の版のカバーは、まず片付く（新しい版が判定するまで、投稿は描かれない）');
  await until(() => actions(h).join() === 'hide,show', 5000);
  assert.deepEqual(actions(h), ['hide', 'show']);
  assert.equal(covers(h), 1, 'カバーは 1 枚');
  assert.equal(h.w.document.querySelectorAll('.sf-menu-btn').length, 2, '傘のボタンも 1 つずつ');
});

test('裏のタブで中身が変わって、判定し直すのを待っている投稿も、前の版が片付ける（押しても開かないカバーを残さない）', async () => {
  const h = await open({ posts });
  await until(() => covers(h) === 1, 5000);
  const art = h.w.document.querySelector('article');
  hideTab(h, true);
  art.querySelector('[data-testid="tweetText"]').append(h.w.document.createElement('span'));
  await sleep(50);
  assert.equal(art.dataset.sfDone, undefined);
  update(h);
  assert.equal(covers(h), 0);
  hideTab(h, false);
  await until(() => actions(h).join() === 'hide,show', 5000);
  assert.equal(covers(h), 1);
  [...art.querySelectorAll('button')].find((b) => b.textContent === '表示する').click();
  await sleep(100);
  assert.equal(art.dataset.sfAction, 'show', '1 回で開く');
});

test('隠した投稿のページで更新されても、題名は伏せたまま引き継ぎ、「表示する」で元に戻る', async () => {
  const title = 'Xユーザーのひかるさん: 「ネタバレ注意 あの人が裏切った」 / X';
  const html = page({ tweets: [{ id: '9', handle: 'hikaru', name: 'ひかる', text: 'ネタバレ注意 あの人が裏切った' }] }).replace(/<title>[^<]*/, `<title>${title}`);
  const h = await open({ html, url: 'https://x.com/hikaru/status/9' });
  const doc = h.w.document;
  const masked = 'ネタバレの可能性があります / X';
  await until(() => doc.title === masked, 5000);
  update(h);
  assert.equal(doc.title, masked, '新しい版が設定を読むまでのあいだも');
  await until(() => actions(h).join() === 'hide', 5000);
  await sleep(100);
  assert.equal(doc.title, masked);
  assert.equal(doc.documentElement.dataset.sfTitle, undefined);
  [...doc.querySelectorAll('.sf-ph button')].find((b) => b.textContent === '表示する').click();
  await until(() => doc.title === title, 2000);
  assert.equal(doc.title, title);
});

test('隠した投稿のページから移ってすぐ更新されても、X が次の題名を書くまで、題名は伏せたまま', async () => {
  const title = 'Xユーザーのひかるさん: 「ネタバレ注意 あの人が裏切った」 / X';
  const html = page({ tweets: [{ id: '9', handle: 'hikaru', name: 'ひかる', text: 'ネタバレ注意 あの人が裏切った' }] }).replace(/<title>[^<]*/, `<title>${title}`);
  const h = await open({ html, url: 'https://x.com/hikaru/status/9' });
  const doc = h.w.document;
  const masked = 'ネタバレの可能性があります / X';
  await until(() => doc.title === masked, 5000);
  h.w.history.pushState({}, '', '/home');
  doc.body.append(doc.createElement('p'));
  await sleep(60);
  update(h);
  await until(() => actions(h).join() === 'hide', 5000);
  await sleep(300);
  assert.equal(doc.title, masked);
  assert.equal(doc.documentElement.dataset.sfTitleOf, undefined);
  doc.title = 'ホーム / X';
  await sleep(60);
  assert.equal(doc.title, 'ホーム / X');
});

// 0.2.x は交代の合図を知らず、外から止められない。傘を閉じていたタブには sf-on が無いので、足した style の有無で見分ける。
// 見落とすと 2 つが混ざって動き、タブを切り替えたときに、古い版がこちらのカバーをはがしていた
for (const level of [0, 3]) {
  test(`0.2.x が残っているタブでは始めない。傘がひらいているときだけ、読み込み直しを案内する（強さ ${level}）`, async () => {
    const html = page({ tweets: posts })
      .replace('<html lang="ja">', `<html lang="ja"${level ? ' class="sf-on"' : ''}>`)
      .replace('</head>', '<style data-sf="dynamic"></style></head>')
      .replaceAll('<article data-testid="tweet"', '<article data-sf-done="1" data-sf-action="show" data-testid="tweet"');
    const h = await open({ html, settings: { level, levelChosen: true } });
    const bars = () => h.w.document.querySelectorAll('.sf-stop').length;
    await sleep(500);
    assert.equal(covers(h), 0);
    assert.equal(bars(), level ? 1 : 0);
    if (level) return;
    await h.set({ settings: { level: 3, levelChosen: true } });
    await until(bars, 3000);
    assert.equal(bars(), 1, 'ひらいたら案内する');
    assert.equal(covers(h), 0);
  });
}
