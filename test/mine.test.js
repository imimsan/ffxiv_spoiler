// 自分の投稿は隠さない（自分で書いたものは、自分へのネタバレにならない）。
// 本人の ID は、X の左の列の「プロフィール」の行き先から読む。保存も送信もしない
const test = require('node:test');
const assert = require('node:assert/strict');
const SF = require('./load-shared.js');
const { open, sleep, closeAll, hideTab } = require('./content-harness.js');
const { page } = require('./e2e/fixture.js');

test.afterEach(closeAll);

const judge = (info, over) => {
  const c = Object.assign(
    { level: 3, me: 'watashi', spoilerWords: ['ヴァルド'], relatedWords: ['ff14'], ignoredWords: new Set(), sharedAuthors: new Set(['watashi', 'ff_fan']), manualAuthors: {}, manualHidden: new Set(), cache: new Map(), relatedPostCount: () => 9, worlds: [] },
    over
  );
  const p = Object.assign({ id: '1', quotedId: null, text: '', handle: 'watashi', displayName: 'わたし', hasMedia: false }, info);
  p.text = SF.normalize(p.text);
  return SF.judge(p, c).action;
};

test('自分の投稿は、語・話題・画像のどれでも隠さない。自分で「ネタバレが見えた」を押した投稿だけは隠す', () => {
  for (const level of [1, 3, 5]) {
    assert.equal(judge({ text: 'ヴァルドのところで泣いた' }, { level }), 'show');
    assert.equal(judge({ text: '#FF14 の写真', hasMedia: true }, { level }), 'show');
    assert.equal(judge({ text: '※ネタバレ' }, { level }), 'show');
  }
  assert.equal(judge({}, { sharedHidden: new Set(['1']) }), 'show', 'みんなの報告で隠れた投稿も、本人には見える');
  assert.equal(judge({}, { manualHidden: new Set(['1']) }), 'hide');
  // ほかの人の投稿は、これまでどおり。本人の ID が分からないときも、これまでどおり
  assert.equal(judge({ handle: 'someone', text: 'ヴァルド' }), 'hide');
  assert.equal(judge({ text: 'ヴァルド' }, { me: null }), 'hide');
});

test('自分がほかの人の投稿を引用しているときは、ふつうに見る。自分が流した・自分を引用した投稿は、自分のせいでは隠さない', () => {
  assert.equal(judge({ text: 'これすごい ヴァルド', quotedId: '2', quotedHandle: 'someone' }), 'hide');
  assert.equal(judge({ text: 'これすごい', quotedId: '2', quotedHandle: 'ff_fan', hasMedia: true }), 'blurMedia', '引用元の人の画像');
  assert.equal(judge({ text: 'つづき ヴァルド', quotedId: '2', quotedHandle: 'watashi' }), 'show', '自分の投稿を引用した、自分の投稿');
  assert.equal(judge({ text: 'つづき ヴァルド', quotedId: '2', quotedHandle: null }), 'hide', 'だれの投稿か分からない引用');
  assert.equal(judge({ handle: 'someone', quotedId: '2', quotedHandle: 'watashi', hasMedia: true }, { relatedPostCount: () => 0 }), 'show');
  assert.equal(judge({ handle: 'someone', repostedBy: 'watashi', hasMedia: true }, { relatedPostCount: () => 0 }), 'show');
});

const posts = [
  { id: '11', handle: 'Watashi', name: 'わたし', text: 'ヴァルドのところで泣いた' },
  { id: '12', handle: 'someone', name: 'だれか', text: 'ヴァルドのところで泣いた' },
];
const action = (h, id) => h.w.document.querySelector(`[data-sf-key="${id}"]`).dataset.sfAction;

for (const newX of [false, true]) {
  test(`X の上: 自分の投稿は出したまま、傘のボタンも付けない（${newX ? '新しい' : 'これまでの'} X の画面）`, async () => {
    const h = await open({ html: page({ tweets: posts, me: 'Watashi', newX }) });
    await sleep(300);
    assert.equal(action(h, '11'), 'show');
    assert.equal(h.w.document.querySelector('[data-sf-key="11"] .sf-menu-btn'), null);
    assert.equal(action(h, '12'), 'hide');
    // 読み取った ID は、どこにも保存しない・送らない
    assert.ok(!/watashi/i.test(JSON.stringify(h.data)));
  });
}

test('X の上: 左の列があとから描かれても、次に投稿を判定するときに見つけて、隠した自分の投稿を出す', async () => {
  const h = await open({ posts });
  await sleep(300);
  assert.equal(action(h, '11'), 'hide');
  const doc = h.w.document;
  doc.querySelector('.nav').insertAdjacentHTML('beforeend', '<a href="/Watashi" data-testid="AppTabBar_Profile_Link">プロフィール</a>');
  await sleep(600);
  const { tweet } = require('./e2e/fixture.js');
  doc.getElementById('tl').insertAdjacentHTML('beforeend', tweet({ id: '13', handle: 'someone', name: 'だれか', text: '猫' }, 3));
  await sleep(600);
  assert.equal(action(h, '11'), 'show');
  assert.equal(action(h, '12'), 'hide');
});

test('シークレットウィンドウで見た投稿は、「クリアしたら読む」にも、FF14 の話題を投稿した人の控えにも、隠した数にも残さない', async () => {
  const seen = async (incognito) => {
    const h = await open({ n: 6, incognito });
    await sleep(2600);
    hideTab(h, true); // 数は、タブが裏に回ったときにまとめて送る
    await sleep(50);
    return ['readLater', 'relatedPosts', 'metrics'].map((k) => h.counts.messages[k] || 0);
  };
  assert.deepEqual(await seen(true), [0, 0, 0]);
  assert.ok((await seen(false)).every((n) => n > 0));
});

// 2026-12-24 の報告: 自分の告知（FF14 の話題＋ストアのカード）が、投稿を開いたページで「断り書きがあります」と隠れた
const CARD =
  '<a href="https://t.co/x"><div>ネタバレよけ傘 - Chrome Web Store</div><div>FF14 8.0 のネタバレ防止に。ネタバレを含みます。</div></a>';
const opened = { id: '900', handle: 'Watashi', name: 'わたし', text: 'FF14 8.0のネタバレっぽいポストだけをたたむ拡張機能を作りました' + CARD, reply: true };
const NAME_MARK = 'id="_r_0_-author" class="x-middot-group"';
const own = (h) => h.w.document.querySelector('article').dataset.sfAction;
const noMark = (x) => x.replace(NAME_MARK, '');
const pages = {
  'そのまま': (x) => x,
  '名前の行に目印がない': noMark,
  '名前の行にも日時にも目印がない': (x) => noMark(x).replace('id="_r_0_-time"', ''),
  '投稿の中のリンクからは分からず、URL だけが手がかり': (x) => noMark(x).replaceAll('/Watashi/status/900', '/i/web/status/900'),
  '日時が /i/status/ を指す': (x) => noMark(x).replaceAll('/Watashi/status/900', '/i/status/900'),
  '投稿を指すリンクがどこにもない': (x) => noMark(x).replace(/<a id="_r_0_-time"[^>]*>([^<]*)<\/a>/, '<span>$1</span>').replace(/<a href="\/Watashi\/status\/900\/quotes"[^>]*>[^<]*<\/a>/, ''),
  '日時の行が、人の行と同じ目印を持つ': (x) => x.replace(/class="date-row sub"([^>]*)>/, 'class="date-row sub x-middot-group"$1><a href="/i/boost">ブースト</a>'),
};
for (const [name, change] of Object.entries(pages)) {
  test(`開いた自分の投稿は隠さない: ${name}`, async () => {
    const plain = page({ tweets: [opened], me: 'Watashi', newX: true });
    const html = change(plain);
    if (name !== 'そのまま') assert.notEqual(html, plain, '見本の作りが変わり、試験になっていない');
    const h = await open({ html, url: 'https://x.com/Watashi/status/900' });
    await sleep(300);
    assert.equal(own(h), 'show');
  });
}

test('左の列があとから出ても、投稿が動かなくても、自分の投稿だと分かったら出す', async () => {
  const html = page({ tweets: [opened], me: 'Watashi', newX: true });
  const nav = html.match(/<nav[\s\S]*?<\/nav>/)[0];
  const h = await open({ html: html.replace(nav, '<nav class="nav"></nav>'), url: 'https://x.com/Watashi/status/900' });
  await sleep(300);
  assert.equal(own(h), 'hide', '本人の ID が分からないあいだは、これまでどおり');
  // 左の列だけが描かれる。投稿は動かないので、判定し直すきっかけがない
  h.w.document.querySelector('nav').outerHTML = nav;
  await sleep(2500);
  assert.equal(own(h), 'show');
});

test('一度隠したあとで自分の投稿だと分かったときは、「弱めない」決まりより優先して出す', async () => {
  const html = page({ tweets: [opened], me: 'Watashi', newX: true }).replace(NAME_MARK, 'data-x="1"').replace('>@Watashi<', '><').replace('id="_r_0_-time"', '').replaceAll('/Watashi/status/900', '/i/web/status/900');
  const h = await open({ html, url: 'https://x.com/i/web/status/900' });
  await sleep(300);
  assert.equal(own(h), 'hide');
  const row = h.w.document.querySelector('[data-x="1"]');
  row.outerHTML = `<div ${NAME_MARK}><a href="/Watashi"><div dir="auto" class="name">わたし</div></a><span dir="ltr" class="sub">@Watashi</span></div>`;
  await sleep(600);
  assert.equal(own(h), 'show');
});

test('投稿 ⇄ 一覧を行き来しても、自分の投稿は出たまま', async () => {
  const detail = pages['投稿を指すリンクがどこにもない'](page({ tweets: [opened], me: 'Watashi', newX: true }));
  const list = page({ tweets: [{ ...opened, reply: false }], me: 'Watashi', newX: true });
  const tl = (x) => new (require('jsdom').JSDOM)(x).window.document.querySelector('#tl').innerHTML;
  const h = await open({ html: list });
  const seen = [];
  for (const [path, html] of [['/Watashi/status/900', detail], ['/home', list], ['/Watashi/status/900', detail], ['/home', list]]) {
    h.w.history.pushState({}, '', path);
    h.w.document.querySelector('#tl').innerHTML = tl(html);
    await sleep(300);
    seen.push(own(h));
  }
  assert.deepEqual(seen, ['show', 'show', 'show', 'show']);
});

const spoiler = '8.0のヴァルドのところで泣いた';
const quoting = { id: '900', handle: 'Watashi', name: 'わたし', text: 'これすごい', quote: { id: '2', handle: 'someone', name: 'だれか', text: spoiler } };
for (const reply of [false, true]) {
  const where = reply ? '開いたページ' : '一覧';
  test(`ほかの人の投稿を引用した自分の投稿は、引用の中身が外れても出さない（${where}）`, async () => {
    const h = await open({ html: page({ tweets: [{ ...quoting, reply }], me: 'Watashi', newX: true }) });
    await sleep(300);
    const seen = [own(h)];
    const q = h.w.document.querySelector('.quote');
    const at = q.parentElement;
    for (let i = 0; i < 3; i++) {
      q.remove();
      await sleep(200);
      seen.push(own(h));
      at.appendChild(q);
      await sleep(200);
      seen.push(own(h));
    }
    assert.ok(seen.every((x) => x === 'hide'), seen.join(' '));
  });
  test(`引用にも自分にも目印がないときも、引用されたネタバレは隠す。自分の投稿の引用なら出す（${where}）`, async () => {
    const strip = (x) => x.replace(/id="_r_0_(?:q)?-?(?:author|time)"/g, '').replace(/id="_r_0_-author"|id="_r_0_-time"/g, '').replace(/(<main[\s\S]*)/, (m) => m.replace(/ x-middot-group|x-middot-group/g, ''));
    const url = 'https://x.com/Watashi/status/900';
    const a = await open({ html: strip(page({ tweets: [{ ...quoting, reply }], me: 'Watashi', newX: true })), url });
    await sleep(300);
    assert.equal(own(a), 'hide');
    const mine = { ...quoting, quote: { ...quoting.quote, handle: 'Watashi', name: 'わたし' } };
    const b = await open({ html: strip(page({ tweets: [{ ...mine, reply }], me: 'Watashi', newX: true })), url });
    await sleep(300);
    assert.equal(own(b), 'show');
  });
}

test('ほかの人の開いた投稿は隠す。自分の投稿の URL が本文にあっても、自分への返信でも、自分のものと取り違えない', async () => {
  const other = { ...opened, handle: 'someone', name: 'だれか', text: `${spoiler} <a href="/Watashi/status/900">x.com/Watashi/status/900</a>`, id: '901' };
  const url = 'https://x.com/someone/status/901';
  const plain = page({ tweets: [other], me: 'Watashi', newX: true });
  const to = '<div>返信先: <a href="/Watashi"><span>@Watashi</span></a></div>';
  for (const html of [plain, noMark(plain).replace('id="_r_0_-time"', ''), noMark(plain).replace(/<span id="_r_0_-text"/, to + '<span id="_r_0_-text"').replace(/<span dir="ltr" class="sub">@someone<\/span>/, '')]) {
    const h = await open({ html, url });
    await sleep(300);
    assert.equal(own(h), 'hide');
  }
});

test('ID を引用・本文・動画のリンクから借りたときは、そこから投稿者を決めない', async () => {
  const strip = (x) => noMark(x).replace(/<a id="_r_0_-time"[^>]*>([^<]*)<\/a>/, '<span>$1</span>').replace(/<a href="\/\w+\/status\/\d+\/quotes"[^>]*>[^<]*<\/a>/, '');
  const base = { id: '901', handle: 'someone', name: 'だれか', text: spoiler, reply: true };
  const quote = { id: '900', handle: 'Watashi', name: 'わたし', text: 'これ見て' };
  const video = (x) => x.replace('id="_r_0_-text"', 'id="_r_0_-text" data-v').replace(/(<span id="_r_0_-text")/, '<a href="/Watashi/status/900/video/1">動画</a>$1');
  const cases = [
    [strip(page({ tweets: [{ ...base, quote }], me: 'Watashi', newX: true })), 'https://x.com/Watashi/status/900/quotes'],
    [strip(page({ tweets: [{ ...base, text: `${spoiler} <a href="/Watashi/status/900">x</a>` }], me: 'Watashi', newX: true })), 'https://x.com/Watashi/status/900'],
    [strip(page({ tweets: [{ ...base, text: `${spoiler} <a href="/Watashi/status/900">x</a>` }], me: 'Watashi', newX: true })).replace('id="_r_0_-text"', ''), 'https://x.com/someone/status/901'],
    [video(noMark(page({ tweets: [base], me: 'Watashi', newX: true })).replace('id="_r_0_-time"', '')), 'https://x.com/someone/status/901'],
  ];
  for (const [html, url] of cases) {
    const h = await open({ html, url });
    await sleep(300);
    assert.equal(own(h), 'hide', url);
  }
});

test('自分の投稿の引用は、引用の名前があとから描かれても出す。リンクのカードが入れ子の article でも、引用とは取り違えない', async () => {
  const mine = { ...quoting, quote: { ...quoting.quote, handle: 'Watashi', name: 'わたし' } };
  const full = page({ tweets: [mine], me: 'Watashi', newX: true });
  const h = await open({ html: full.replace('data-href="/Watashi/status/2"', '').replace(/<div id="_r_0_q-author"[\s\S]*?<\/div>\s*(?=<)/, '').replace(/<a id="_r_0_q-time"[^>]*>[^<]*<\/a>/, '') });
  await sleep(300);
  h.w.document.querySelector('.quote').outerHTML = full.match(/<div role="link" data-href="\/Watashi\/status\/2"[\s\S]*?<\/article><\/div>/)[0];
  await sleep(500);
  assert.equal(own(h), 'show');
  const card = { ...opened, text: `告知です<div role="link" data-href="https://example.com/a"><article><div>※ネタバレを含みます</div></article></div>` };
  const c = await open({ html: page({ tweets: [card], me: 'Watashi', newX: true }), url: 'https://x.com/Watashi/status/900' });
  await sleep(300);
  assert.equal(own(c), 'show');
});
