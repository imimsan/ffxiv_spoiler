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
  // 目印が当たらなくなっても、文字は読む（読むところではなく「読まないところ」を決めているため）
  assert.equal(SF.extract(a).base, '');
  assert.equal(SF.extract(a).text, 'ヴァルド');
});

test('目印に当たらない部品（アンケート・記事のカード・背景情報）の文字も読み、名前・日時・操作の数字・自分の部品は読まない', () => {
  const dom = new JSDOM(`<article data-testid="tweet">
    <a href="/tiamat_fan"><span data-testid="socialContext">ひかる@Tiamatさんがリポストしました</span></a>
    <div data-testid="User-Name"><a href="/neko"><span>ねこ</span></a><a href="/neko"><span>@neko</span></a><a href="/neko/status/5"><time>2時間</time></a></div>
    <div>返信先: <a href="/ff14_lover">@ff14_lover</a>さん</div>
    <div data-testid="tweetText">いちばん泣いた場面は？</div>
    <div data-testid="cardPoll"><div role="radio">ヴァルドの最期</div><div role="radio">その他</div></div>
    <div role="group"><button>48</button></div>
    <div class="sf-ph">ネタバレの可能性があります</div>
    <div class="sf-mcover">FF14をプレイしている人の投稿です</div>
  </article>`);
  const post = dom.window.document.querySelector('article');
  const info = SF.extract(post);
  assert.ok(info.text.includes('ヴァルドノ最期'), info.text);
  for (const w of ['tiamat', 'ff14', '48', '可能性', 'リポスト']) assert.ok(!info.text.includes(w), `「${w}」は読まない: ${info.text}`);
  assert.equal(info.repostedBy, 'tiamat_fan');
  // 投稿 ID がないときの目印（base）には、票の数や残り時間のように変わっていく文字を入れない（入れると、別の投稿とみなしてしまう）
  post.querySelector('a[href*="/status/"]').remove();
  assert.equal(SF.extract(post).base, SF.normalize('いちばん泣いた場面は？'));
});

test('新しい X のように、リポストした人の名前に目印がなくても、話題の語として読まない', () => {
  const dom = new JSDOM(`<article><div><a href="/ff_fan"><span>FF14だいすき</span></a>さんがリポスト</div><div>FF14だいすきさんがリポストしました</div>
    <div dir="auto" class="whitespace-pre-wrap">猫がかわいい</div></article>`);
  assert.ok(!/ff14/i.test(SF.extract(dom.window.document.querySelector('article')).rawText));
});

test('画像の置き場所の目印がなくても、X の画像の置き場（CDN）の絵があれば、画像ありとして扱う', () => {
  const dom = new JSDOM('<article><a id="_r_1_-time" href="/neko/status/5">2時間</a><a href="https://t.co/x"><div><img src="https://pbs.twimg.com/card_img/1/x?format=jpg" alt=""></div><div>まとめ</div></a></article>');
  assert.equal(SF.extract(dom.window.document.querySelector('article')).hasMedia, true);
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

// 投稿を開いたページで、その投稿がほかの投稿を引用しているとき（2026-12-21 報告）。
// 外側の投稿の日時は引用より後ろにあり、名前の行には目印がないことがある。
// 「最初に見つかった名前の行・日時」を外側のものとすると、引用された側と取り違える
function focalWithQuote({ marker }) {
  const head = marker
    ? '<div data-testid="User-Name"><a role="link" href="/Focal_User"><span>せんとう</span></a><a href="/Focal_User"><span>@Focal_User</span></a></div>'
    : '<div><a href="/Focal_User"><div>せんとう</div></a><span>@Focal_User</span></div>';
  const dom = new JSDOM(`<article data-testid="tweet"><div class="row">${head}</div>
    <div><div role="link" tabindex="0"><div data-testid="User-Name"><a role="link" href="/Quoted_One"><span>いんよう</span></a><span>@Quoted_One</span>
      <a href="/Quoted_One/status/700"><time>11時間</time></a></div><div data-testid="tweetText">引用の本文</div></div></div>
    <div><a href="/Focal_User/status/951"><time datetime="2026-12-21">午後3:10</time></a></div>
    <div role="group"></div></article>`);
  return dom.window.document.querySelector('article');
}

test('開いたページの引用つきの投稿: 名前の行に目印がなくても、投稿者と ID を引用された側と取り違えない', () => {
  const info = SF.extract(focalWithQuote({ marker: false }));
  assert.equal(info.id, '951');
  assert.equal(info.quotedId, '700');
  assert.equal(info.handle, 'focal_user');
  assert.equal(info.quotedHandle, 'quoted_one');
  assert.equal(info.quotedDisplayName, 'いんよう');
  assert.ok(info.rawText.includes('引用の本文'));
});

test('開いたページの引用つきの投稿: 名前の行に目印があるときも、日時が引用より後ろにある投稿の ID を取り違えない', () => {
  const info = SF.extract(focalWithQuote({ marker: true }));
  assert.equal(info.id, '951');
  assert.equal(info.quotedId, '700');
  assert.equal(info.handle, 'focal_user');
  assert.equal(info.displayName, 'せんとう');
  assert.equal(info.quotedHandle, 'quoted_one');
});

test('引用の枠の中かどうかを見分ける（旧 X は role="link" の枠、新しい X は投稿の中の article）', () => {
  const a = focalWithQuote({ marker: true });
  const users = a.querySelectorAll('[data-testid="User-Name"]');
  assert.equal(SF.inQuote(users[0], a), false);
  assert.equal(SF.inQuote(users[1], a), true);
  // 新しい X: 外側の投稿を囲む role="link" は引用ではない
  const dom = new JSDOM('<div role="link" data-href="/a/status/1"><article role="none"><div id="x-author">a</div><div role="link"><article role="none"><div id="xq-author">q</div></article></div></article></div>');
  const outer = dom.window.document.querySelector('article');
  assert.equal(SF.inQuote(dom.window.document.querySelector('#x-author'), outer), false);
  assert.equal(SF.inQuote(dom.window.document.querySelector('#xq-author'), outer), true);
});

// X は絵文字を画像で描く。「ねこ🐈@Tiamat」という名前は「ねこ」＋画像＋「@Tiamat」に分かれ、名前の中の「@Tiamat」が ID に見えていた。
// そのまま登録すると、@tiamat という別の人を、みんなのリストに送ってしまう
test('表示名の中の「@…」を、その人の ID と取り違えない', () => {
  const one = (user) => SF.extract(new JSDOM(`<article data-testid="tweet"><div data-testid="User-Name">${user}<a href="/neko_gohan/status/5"><time>1分</time></a></div><div data-testid="tweetText">猫</div></article>`).window.document.querySelector('article'));
  const emoji = '<img alt="🐈" src="data:,">';
  const at = '<a href="/neko_gohan"><span>@neko_gohan</span></a>';
  for (const [user, why] of [
    [`<a role="link" href="/neko_gohan"><span><span>ねこ</span>${emoji}<span>@Tiamat</span></span></a>${at}`, '絵文字のあとの @'],
    [`<a role="link" href="/neko_gohan"><span><span>@someone</span></span></a>${at}`, '名前が @ だけ'],
    [`<span><span>ねこ</span>${emoji}<span>@Tiamat</span></span><span>@neko_gohan</span>`, '名前がリンクでない'],
    [`<a role="link" href="/neko_gohan"><span>ねこ${emoji}</span></a>`, '@ の行がない'],
  ]) assert.equal(one(user).handle, 'neko_gohan', why);
  // 引用の中では、名前がリンクになっていない
  const q = new JSDOM(`<article data-testid="tweet"><div data-testid="User-Name"><a role="link" href="/mog"><span>もぐ</span></a><a href="/mog"><span>@mog</span></a><a href="/mog/status/5"><time>1分</time></a></div><div data-testid="tweetText">これ</div>
    <div role="link"><div data-testid="User-Name"><div><span><span>ねこ</span>${emoji}<span>@Tiamat</span></span></div><div><span>@neko_gohan</span></div><time>2時間</time></div><div data-testid="tweetText">猫</div></div></article>`);
  const info = SF.extract(q.window.document.querySelector('article'));
  assert.deepEqual([info.handle, info.quotedHandle], ['mog', 'neko_gohan']);
});

test('絵文字の画像は、断り書きを見る文にだけ入れる（「⚠️ネタバレ⚠️」を見落とさないように）', () => {
  const img = (e) => `<img alt="${e}" draggable="false" src="data:,">`;
  const dom = new JSDOM(`<article data-testid="tweet"><div data-testid="tweetText"><span>8.0おわった</span>${img('⚠️')}<span>ネタバレ</span>${img('⚠️')}<span>あの人が帰ってきた</span></div></article>`);
  const info = SF.extract(dom.window.document.querySelector('article'));
  assert.equal(info.rawText, '8.0おわった⚠️ネタバレ⚠️あの人が帰ってきた');
  assert.equal(info.text, SF.normalize('8.0おわったネタバレあの人が帰ってきた'));
  assert.equal(SF.hasCare(info.rawText, info.text), true);
  assert.equal(dom.window.document.querySelectorAll('img').length, 2, '画面の絵文字には触らない');
});
