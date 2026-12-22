// 投稿の中の名前の行・列を見つけ、案内や帯を置く場所を決める道具（extension/src/content/layout.js）。
// X をまねた見本のページ（test/e2e/fixture.js）で、旧 X・新 X、一覧・開いたページ、引用つきを確かめる。
// 本物の X には接続しない。見た目の大きさは jsdom では測れないので、置いたあとの置き直し（fixBar）は e2e（bars.js）で確かめる
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const SF = require('./load-shared.js');
require('../extension/src/content/extract.js');
require('../extension/src/content/layout.js');
const { page } = require('./e2e/fixture.js');

const sel = SF.DEFAULT_CONFIG.selectors;
const L = SF.layout;
// 置いたあとに測り直す処理は、ここでは動かさない
globalThis.requestAnimationFrame = () => 0;

const QUOTE = { id: '700', handle: 'q_user', name: 'いんよう', text: '引用の本文', media: '#333, #777' };
const LIST = { id: '953', handle: 'b_user', name: 'にばんめ', text: '一覧の投稿', quote: QUOTE };
const focal = (o = {}) => Object.assign({ id: '951', handle: 'focal_user', name: 'せんとう', text: '開いたページの投稿', reply: true, flat: true, quote: QUOTE }, o);

function open(tweets, { newX = false, bare = false } = {}) {
  const doc = new JSDOM(page({ theme: 'dark', newX, tweets })).window.document;
  const article = doc.querySelector(sel.article);
  if (bare) {
    // 本物の X の開いたページをまねる: 外側の投稿の名前の行に、いつもの目印がない
    const u = article.querySelector('[id$="-author"], [data-testid="User-Name"]');
    u.removeAttribute('id');
    u.removeAttribute('data-testid');
    u.className = '';
  }
  return { doc, article, info: SF.extract(article, sel) };
}
const concealed = (article, q) => [...article.querySelectorAll(q)].every((n) => n.closest('[data-sf-conceal]'));

for (const newX of [false, true]) {
  const x = newX ? '新 X' : '旧 X';

  test(`${x}・一覧: 名前の行を残し、本文・引用・操作の行に消す目印を付ける`, () => {
    const { article, info } = open([LIST], { newX });
    const row = L.concealBody(article, info.handle, sel);
    assert.ok(row, '名前の行が見つかる');
    assert.equal(row.dataset.sfHeadrow, '1');
    assert.ok(row.textContent.includes('にばんめ'));
    assert.ok(!row.closest('[data-sf-conceal]'), '名前の行は消さない');
    assert.ok(concealed(article, '.text'), '本文');
    assert.ok(concealed(article, '.quote'), '引用');
    assert.ok(concealed(article, '.actions'), '操作の行');
    L.clearConceal(article);
    assert.equal(article.querySelectorAll('[data-sf-conceal], [data-sf-headrow]').length, 0);
  });

  for (const bare of [false, true]) {
    for (const withText of [true, false]) {
      test(`${x}・開いたページ・引用つき（${bare ? '目印なし' : '目印あり'}・${withText ? '本文あり' : '本文なし'}）: 引用された側を名前の行と取り違えない`, () => {
        const { article, info } = open([focal({ text: withText ? '開いたページの投稿' : '' })], { newX, bare });
        assert.equal(info.handle, 'focal_user');
        assert.equal(info.quotedHandle, 'q_user');
        const head = L.findHead(article, info.handle, sel);
        assert.ok(head && !SF.inQuote(head, article), '手がかりは引用の外');
        const row = L.concealBody(article, info.handle, sel);
        assert.ok(row, '名前の行が見つかる');
        assert.ok(row.textContent.includes('せんとう') && !row.textContent.includes('いんよう'), '残す行は外側の投稿の名前だけ');
        assert.ok(concealed(article, '.quote'), '引用の枠');
        assert.ok(concealed(article, '.qtext') && concealed(article, '.qphoto'), '引用の本文と画像');
        assert.ok(concealed(article, '.date-row') && concealed(article, '.actions'), '日時と操作の行');
      });
    }
  }

  test(`${x}・開いたページ: 帯は、名前の行と同じ列の中の、操作の行を含む子のすぐ下に置く`, () => {
    for (const actWrap of [false, true]) {
      const { doc, article, info } = open([focal({ actWrap })], { newX });
      const bar = doc.createElement('div');
      bar.className = 'sf-revealbar';
      L.attachBar(article, bar, info.handle, sel);
      const prev = bar.previousElementSibling;
      assert.ok(prev && prev.matches(actWrap ? '.act-wrap' : '.actions'), `操作の行${actWrap ? 'を入れた箱' : ''}のすぐ下（${prev && prev.className}）`);
      assert.equal(bar.parentElement, article.querySelector('.focal-col'), '名前の行と同じ列');
      assert.ok(bar.classList.contains('sf-in-col'));
      assert.equal(article.dataset.sfBar, '1');
      assert.ok(bar.compareDocumentPosition(article.querySelector('.reply-row')) & 4, '返信の欄より上');
    }
  });

  test(`${x}・一覧: 帯は操作の行のすぐ下に置く`, () => {
    const { doc, article, info } = open([LIST], { newX });
    const bar = doc.createElement('div');
    L.attachBar(article, bar, info.handle, sel);
    assert.ok(bar.previousElementSibling.matches('.actions'));
  });
}

test('その投稿のものだけを選ぶ（ほかの投稿の中の要素は選ばない）', () => {
  const { doc } = open([LIST, { id: '954', handle: 'c_user', name: 'さんばん', text: 'ふつうの投稿' }]);
  const [a, b] = doc.querySelectorAll(sel.article);
  const own = L.ownOf(a, sel);
  assert.equal(own(a.querySelector('.text')), true);
  assert.equal(own(b.querySelector('.text')), false);
});
