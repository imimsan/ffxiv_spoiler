const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const SF = require('./load-shared.js');
require('../extension/src/content/extract.js');

// X の投稿部品をまねた最小限の HTML
function article({ withQuote = false, media = false } = {}) {
  const dom = new JSDOM(`<article data-testid="tweet">
    <div data-testid="User-Name">
      <a role="link" href="/hikaru_ff"><span>ひかる@Tiamat</span></a>
      <a href="/hikaru_ff"><span>@Hikaru_FF</span></a>
      <a href="/hikaru_ff/status/111"><time datetime="2026-12-19">1分</time></a>
    </div>
    <div data-testid="tweetText">ついに<a href="/hashtag/FF14">#ＦＦ１４</a> 8.0 クリア</div>
    ${media ? '<div data-testid="tweetPhoto"><img src="x.png"></div>' : ''}
    ${
      withQuote
        ? `<div role="link"><div data-testid="User-Name"><span>公式</span><span>@FF_XIV_JP</span>
             <a href="/FF_XIV_JP/status/222"><time>2時間</time></a></div>
           <div data-testid="tweetText">お知らせです</div></div>`
        : ''
    }
  </article>`);
  return dom.window.document.querySelector('article');
}

test('投稿 ID・本文・投稿者・画像の有無を取り出す', () => {
  const info = SF.extract(article({ media: true }));
  assert.equal(info.id, '111');
  assert.equal(info.quotedId, null);
  assert.equal(info.handle, 'hikaru_ff');
  assert.equal(info.displayName, 'ひかる@Tiamat');
  assert.ok(info.text.includes('#ff14'));
  assert.equal(info.hasMedia, true);
});

test('引用元の ID・投稿者・本文も取り出す', () => {
  const info = SF.extract(article({ withQuote: true }));
  assert.equal(info.quotedId, '222');
  assert.equal(info.quotedHandle, 'ff_xiv_jp');
  assert.ok(info.text.includes('オ知ラセデス'));
  assert.equal(info.hasMedia, false);
});

test('画面の目印（セレクター）を差し替えられる', () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<article data-testid="post"><div data-testid="User-Name"><span>@neko</span><a href="/neko/status/5"><time>1</time></a></div><div data-testid="body">ヴァルド</div></article>');
  const a = dom.window.document.querySelector('article');
  const sel = Object.assign({}, SF.DEFAULT_CONFIG.selectors, { text: '[data-testid="body"]' });
  assert.equal(SF.extract(a, sel).text, 'ヴァルド');
  assert.equal(SF.extract(a).text, '');
});

test('画像の説明文（alt）も判定の文字に含め、X が自動で付ける「画像」は除く', () => {
  const dom = new JSDOM(`<article data-testid="tweet">
    <div data-testid="tweetText">見て</div>
    <div data-testid="tweetPhoto"><img alt="ヴァルドとの決戦" src="a.png"></div>
    <div data-testid="tweetPhoto"><img alt="画像" src="b.png"></div>
  </article>`);
  const info = SF.extract(dom.window.document.querySelector('article'));
  assert.ok(info.rawText.includes('ヴァルドとの決戦'));
  assert.ok(!info.rawText.includes('画像'));
});

// 新しい X（2026 年 11 月から順に配られている、data-testid のない画面）。本物の X では
// 「article はあるのに 1 件も見つからない」状態になっていた（2026-12-20 の報告）
test('新しい X の画面からも、投稿 ID・本文・投稿者・引用元・画像の有無を取り出す', () => {
  const { tweetNew } = require('./e2e/fixture.js');
  const html = tweetNew(
    {
      id: '777', handle: 'Hikaru_FF', name: 'ひかる@Tiamat', text: 'ついに #ＦＦ１４ 8.0 クリア', media: '#000, #fff',
      quote: { id: '888', handle: 'FF_XIV_JP', name: '公式', text: 'お知らせです' },
    },
    1,
  );
  const dom = new JSDOM(`<ul>${html}</ul>`);
  const doc = dom.window.document;
  const sel = SF.DEFAULT_CONFIG.selectors;
  // 引用の article は投稿として数えない（外側の投稿の一部）
  assert.equal(doc.querySelectorAll(sel.article).length, 1);
  const info = SF.extract(doc.querySelector(sel.article));
  assert.equal(info.id, '777');
  assert.equal(info.quotedId, '888');
  assert.equal(info.handle, 'hikaru_ff');
  assert.equal(info.displayName, 'ひかる@Tiamat');
  assert.equal(info.quotedHandle, 'ff_xiv_jp');
  assert.ok(info.text.includes('#ff14'));
  assert.ok(info.rawText.includes('お知らせ'));
  assert.equal(info.hasMedia, true);
  // 同じ本文を 2 回読まない
  assert.equal(info.rawText.split('クリア').length - 1, 1);
});

test('新しい X: パーマリンクが投稿の外（囲む要素の data-href）にしかないときも ID を取り出す', () => {
  const dom = new JSDOM(`<div role="link" data-href="/neko/status/999"><article role="none">
    <div data-post-avatar="true"><a href="/neko"><img alt="@Neko"></a></div>
    <div dir="auto" class="whitespace-pre-wrap">本文だけ</div></article></div>`);
  const a = dom.window.document.querySelector(SF.DEFAULT_CONFIG.selectors.article);
  const info = SF.extract(a);
  assert.equal(info.id, '999');
  assert.equal(info.handle, 'neko');
  assert.equal(info.rawText, '本文だけ');
});

// 新しい X の詳細ページ（2026-12-20 報告）: 名前の行に目印がなくても、パーマリンクから投稿者の ID がわかる
test('名前の行に目印がない投稿は、パーマリンクから投稿者の ID を取る', () => {
  const dom = new JSDOM(`<article role="none"><div class="row"><div><a href="/Focal_User"><div>せんとう</div></a><span>@Focal_User</span></div></div>
    <span id="_r_1_-text" dir="auto">本文</span><a id="_r_1_-time" href="/Focal_User/status/951">午後3:10</a></article>`);
  const info = SF.extract(dom.window.document.querySelector('article'));
  assert.equal(info.id, '951');
  assert.equal(info.handle, 'focal_user');
});
