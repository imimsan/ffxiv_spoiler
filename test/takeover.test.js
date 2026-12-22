// 拡張機能を更新したときの交代の試験。開いている X のタブには、前の版のスクリプトが残っている。
// 前の版は設定も新しい語も受け取れないので、片付けて止まり、新しい版が続きを引き受ける。
// 同じ版がもう動いているときは、2 つ目は何もしない（二重に隠さない）
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll, run } = require('./content-harness.js');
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

test('更新で前の版が切れたタブでは、前の版が片付けて、新しい版が続きを引き受ける', async () => {
  const h = await open({ posts });
  await until(() => covers(h) === 1, 5000);
  const old = h.w.chrome;
  // 前の版の chrome.runtime.id は、更新のあと消える。新しい版は、新しい chrome を持って入ってくる
  h.w.chrome = Object.assign({}, old, { runtime: Object.assign({}, old.runtime) });
  delete old.runtime.id;
  run(h.w);
  assert.equal(covers(h), 0, '前の版のカバーは、まず片付く（新しい版が判定するまで、投稿は描かれない）');
  await until(() => actions(h).join() === 'hide,show', 5000);
  assert.deepEqual(actions(h), ['hide', 'show']);
  assert.equal(covers(h), 1, 'カバーは 1 枚');
  assert.equal(h.w.document.querySelectorAll('.sf-menu-btn').length, 2, '傘のボタンも 1 つずつ');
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
