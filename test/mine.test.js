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
