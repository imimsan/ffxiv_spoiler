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
