// 開いた投稿・自分で隠した投稿の、そのあと。押したとおりになること、開くときに伝えていない理由があとから出てきたら、もう一度聞くこと
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');
const SF = require('./load-shared.js');

test.afterEach(closeAll);

const PEEK = '5 秒だけ見る';
const SHOW = '表示する';
const HIDE = '隠す';
const KNOWN = 'この語を外す（自分だけ）';
const WRONG = 'この語は間違い（みんなに報告）';
const FREE = 'もう隠さない';
const ALL_MEDIA = { level: 5, levelChosen: true };
const photoPost = { id: '1', handle: 'user_a', name: 'A', text: '朝の空', media: '#3a6ea5, #c0d6df' };
const wordPost = { id: '2', handle: 'user_b', name: 'B', text: 'ヴァルドの話' };
const topicPost = { id: '3', handle: 'user_c', name: 'C', text: 'きょうも #FF14' };

const doc = (h) => h.w.document;
const article = (h, i = 0) => doc(h).querySelectorAll('article')[i];
const state = (h, i) => article(h, i).dataset.sfAction;
const find = (root, label) => [...root.querySelectorAll('button')].find((b) => b.textContent === label);
const labels = (root) => (root ? [...root.querySelectorAll('button')].map((b) => b.textContent) : null);
const bar = (h, i) => article(h, i).querySelector('.sf-revealbar');
const reason = (h, i) => article(h, i).querySelector('.sf-ph-reason').textContent;
const toast = (h) => doc(h).querySelector('.sf-toast');
const press = async (root, label, ms = 60) => {
  const b = find(root, label);
  assert.ok(b, `「${label}」がある: ${labels(root)}`);
  b.click();
  await sleep(ms);
};
const menu = async (h, i, re) => {
  article(h, i).querySelector(':scope > .sf-menu-btn').click();
  const b = [...doc(h).querySelectorAll('.sf-menu button')].find((x) => re.test(x.textContent));
  assert.ok(b, String(re));
  b.click();
  await sleep(60);
};
// 保存されたものが変わる（content.js は、続けて届く変化を 0.2 秒まとめてから読む）
const save = async (h, o) => {
  await h.set(o);
  await sleep(500);
};
const type = async (h, text, i) => {
  article(h, i).querySelector('[data-testid="tweetText"]').textContent = text;
  await sleep(80);
};

test('画像を理由に隠した投稿を開いたあと、本文にネタバレ語が出てきたら、もう一度隠して聞く', async () => {
  const h = await open({ posts: [photoPost], settings: ALL_MEDIA });
  await press(article(h), SHOW);
  await type(h, '朝の空と、海');
  assert.equal(state(h), 'show', 'ふつうの続きなら、開いたまま');
  await type(h, '朝の空と、海と、ヴァルドの話');
  assert.equal(state(h), 'hide');
  assert.equal(reason(h), 'ネタバレ語が入っています');
  // 理由を見て開いたら、もう聞かない
  await press(article(h), SHOW);
  await type(h, '朝の空と、海と、ヴァルドの話のつづき');
  assert.equal(state(h), 'show');
});

test('「5 秒だけ見る」のあいだに出てきたネタバレ語でも、すぐ隠す', async () => {
  const h = await open({ posts: [topicPost] });
  await press(article(h), PEEK);
  assert.equal(state(h), 'show');
  await type(h, 'きょうも #FF14 ヴァルドの話');
  assert.equal(state(h), 'hide');
  assert.equal(reason(h), 'ネタバレ語が入っています');
});

test('X が中身を出し入れし続けても、4 回目には開いたままになる', async () => {
  const h = await open({ posts: [topicPost] });
  for (let i = 1; i <= 4; i++) {
    await press(article(h), SHOW);
    assert.equal(state(h), 'show');
    await type(h, 'きょうも #FF14 ヴァルドの話');
    assert.equal(state(h), i < 4 ? 'hide' : 'show', `${i} 回目`);
    if (i === 4) return;
    // X が隠れた投稿の中を作り直して、出てきた文がまた消える
    article(h).querySelector('.sf-ph').remove();
    await type(h, topicPost.text);
    await sleep(500);
  }
});

test('話題の語で隠した投稿に、ネタバレ語があとから付いたら、カバーの理由も書き直す（消えても戻さない）', async () => {
  const h = await open({ posts: [topicPost] });
  assert.equal(reason(h), 'FF14の話題の語が入っています');
  await type(h, 'きょうも #FF14 ヴァルドの話');
  assert.equal(reason(h), 'ネタバレ語が入っています');
  const ph = article(h).querySelector('.sf-ph');
  await type(h, topicPost.text);
  assert.equal(article(h).querySelector('.sf-ph'), ph, 'カバーを作り直さない');
});

test('開いた投稿の帯は、傘を閉じたら消える', async () => {
  const h = await open({ posts: [wordPost] });
  await press(article(h), SHOW);
  assert.ok(bar(h));
  await save(h, { settings: { level: 0, levelChosen: true, lastLevel: 3, offAt: Date.now() } });
  assert.equal(state(h), 'show');
  assert.equal(bar(h), null);
});

test('語を外したあとの「隠す」は、押したとおりに隠す（だれにも送らない）', async () => {
  const h = await open({ posts: [wordPost] });
  await press(article(h), SHOW);
  await press(article(h), KNOWN);
  // 背景が「外した語」を保存する
  await save(h, { knownWords: SF.encode([{ v: 'ヴァルド', t: 1 }]) });
  assert.equal(state(h), 'show');
  assert.ok(bar(h), '開いた投稿の帯に「隠す」が残っている');
  await press(article(h), HIDE);
  assert.equal(state(h), 'hide');
  assert.equal(h.counts.messages.hidePost, undefined);
});

test('「@… は隠さない」を押したら、用の済んだ帯は消える（取り消すと戻る）', async () => {
  const h = await open({ posts: [topicPost] });
  await press(article(h), SHOW);
  const before = labels(bar(h));
  assert.ok(before.includes('この人は隠さない（自分だけ）'), String(before));
  await press(article(h), 'この人は隠さない（自分だけ）');
  assert.equal(state(h), 'show');
  assert.equal(bar(h), null);
  await press(toast(h), '取り消す');
  assert.deepEqual(labels(bar(h)), before);
});

test('5 秒だけ見ているあいだの「ネタバレが見えた」は、すぐ隠す', async () => {
  const h = await open({ posts: [photoPost], settings: ALL_MEDIA });
  await press(article(h), PEEK);
  assert.equal(state(h), 'show');
  await menu(h, 0, /ネタバレが見えた/);
  assert.equal(state(h), 'hide');
  assert.equal(reason(h), '自分で隠した投稿です');
});

test('「もう隠さない」: ほかの理由でも隠れる投稿は、開いたまま、その理由の帯に替える', async () => {
  const h = await open({ posts: [wordPost], saved: { manualHidden: ['2'] } });
  assert.equal(reason(h), '自分で隠した投稿です');
  await press(article(h), SHOW);
  assert.deepEqual(labels(bar(h)), [HIDE, FREE]);
  await press(article(h), FREE);
  assert.equal(state(h), 'show', '押したとたんにたたまない');
  assert.deepEqual(labels(bar(h)), [HIDE, KNOWN, WRONG]);
  assert.equal(h.counts.messages.unhidePost, 1);
  assert.match(toast(h).textContent, /ほかの理由でも隠れる投稿/);
  await press(toast(h), '取り消す');
  assert.equal(state(h), 'hide');
  assert.equal(reason(h), '自分で隠した投稿です');
  assert.equal(h.counts.messages.hidePost, 1);
});

test('「もう隠さない」: 保存を待たずに、すぐふつうの投稿に戻る', async () => {
  const h = await open({ posts: [{ id: '5', handle: 'user_e', name: 'E', text: 'おひる' }], saved: { manualHidden: ['5'] } });
  await press(article(h), SHOW);
  find(article(h), FREE).click();
  assert.equal(state(h), 'show');
  assert.equal(bar(h), null);
});

test('リポストした人が理由の投稿は、開いたページ（リポストした人がいない）でも、その人を「隠さない」にできる', async () => {
  const h = await open({ posts: [{ id: '7', handle: 'user_g', name: 'G', text: 'ただの話' }], settings: { level: 4, levelChosen: true }, saved: { manualAuthors: { ff14_friend: true } } });
  assert.equal(state(h), 'show');
  const main = article(h).querySelector('.main');
  const by = doc(h).createElement('div');
  by.innerHTML = '<span data-testid="socialContext"><a href="/ff14_friend">フレンドさんがリポスト</a></span>';
  main.prepend(by);
  await sleep(80);
  assert.equal(state(h), 'hide');
  // 投稿を開いた: 同じ投稿が、リポストした人なしで描かれる
  const cell = article(h).parentElement;
  by.remove();
  const fresh = article(h).cloneNode(true);
  fresh.querySelectorAll('[class^="sf-"]').forEach((n) => n.remove());
  for (const n of [fresh, ...fresh.querySelectorAll('*')]) for (const k of Object.keys(n.dataset)) if (/^sf/.test(k)) delete n.dataset[k];
  cell.replaceChildren(fresh);
  await sleep(80);
  assert.equal(state(h), 'hide', '開いたページでも隠れている');
  await press(article(h), SHOW);
  assert.ok(labels(bar(h)).includes('@ff14_friend は隠さない（自分だけ）'), String(labels(bar(h))));
});

test('ネタバレかもしれないと伝えてある投稿は、あとから語が出てきても、1 回押せば開く', async () => {
  const lunch = { id: '5', handle: 'user_e', name: 'E', text: 'おひる' };
  const shared = { version: 1, spoiler: SF.encode([]), related: SF.encode([]), authors: SF.encode([]), posts: SF.encode(['5']) };
  // 自分で隠した・ほかの人が報告した・語はカードの中にあって、隠れているあいだに X がカードを片付けた
  for (const [posts, saved, before, after] of [
    [[lunch], { manualHidden: ['5'] }, null, 'おひる ヴァルドの話'],
    [[lunch], { shared }, null, 'おひる ヴァルドの話'],
    [[wordPost], {}, 'きれいな景色', 'きれいな景色 ヴァルドの話'],
  ]) {
    const h = await open({ posts, saved });
    assert.equal(state(h), 'hide');
    if (before) await type(h, before);
    assert.equal(state(h), 'hide');
    await press(article(h), SHOW);
    await type(h, after);
    assert.equal(state(h), 'show', JSON.stringify(saved));
  }
});

test('見たあとで理由が変わったカバーには、前に見たときの語や人を直すボタンを出さない', async () => {
  const h = await open({ posts: [topicPost] });
  await press(article(h), PEEK);
  await press(article(h), 'いま隠す');
  const fix = labels(article(h).querySelector('.sf-ph'));
  assert.ok(fix.includes(KNOWN), `同じ理由なら出す: ${fix}`);
  await sleep(450); // 入れ替わったカバーは、少しのあいだ押せない
  await type(h, 'きょうも #FF14 ヴァルドの話');
  assert.equal(reason(h), 'ネタバレ語が入っています');
  assert.deepEqual(labels(article(h).querySelector('.sf-ph')), [PEEK, SHOW]);
  // 新しい理由で見たら、その理由のボタンが出る
  await press(article(h), SHOW);
  assert.ok(labels(bar(h)).includes(WRONG), String(labels(bar(h))));
});

test('「もう隠さない」で、その投稿を引用している投稿も、同じ画面ですぐ戻る', async () => {
  const quote = { id: '5', handle: 'user_e', name: 'E', text: 'おひる' };
  const h = await open({ posts: [quote, { id: '6', handle: 'user_f', name: 'F', text: 'これ見て', quote }], saved: { manualHidden: ['5'] } });
  assert.deepEqual([state(h, 0), state(h, 1)], ['hide', 'hide']);
  await press(article(h), SHOW);
  await press(article(h), FREE);
  await save(h, { manualHidden: [] });
  assert.deepEqual([state(h, 0), state(h, 1)], ['show', 'show']);
});

test('「ネタバレが見えた」の取り消しは、隠したあとで開いていても、押す前に戻す', async () => {
  const h = await open({ posts: [{ id: '5', handle: 'user_e', name: 'E', text: 'おひる' }] });
  await menu(h, 0, /ネタバレが見えた/);
  await press(article(h), SHOW);
  assert.ok(labels(bar(h)).includes(FREE));
  await save(h, { manualHidden: ['5'] }); // 背景が保存する
  await press(toast(h), '取り消す');
  assert.equal(state(h), 'show', '保存が変わるのを待たない（そのあいだ、いったんたたんだりしない）');
  assert.equal(bar(h), null, '「自分で隠した投稿です」の帯を残さない');
  assert.equal(h.counts.messages.unhidePost, 1);
});

test('自分で隠してあった投稿を開いて、もう一度「ネタバレが見えた」を押して取り消しても、前に隠したことは残る', async () => {
  const h = await open({ posts: [{ id: '5', handle: 'user_e', name: 'E', text: 'おひる' }], saved: { manualHidden: ['5'] } });
  await press(article(h), SHOW);
  const before = labels(bar(h));
  assert.ok(before.includes(FREE), String(before));
  await menu(h, 0, /ネタバレが見えた/);
  assert.equal(state(h), 'hide');
  await press(toast(h), '取り消す');
  assert.equal(state(h), 'show');
  assert.deepEqual(labels(bar(h)), before);
  await press(article(h), HIDE);
  assert.equal(reason(h), '自分で隠した投稿です');
  assert.deepEqual([h.counts.messages.hidePost, h.counts.messages.unhidePost], [undefined, undefined]);
});

test('始まる前に「隠さない人」にした人を、始まってから選び直して取り消すと、前の選択に戻る', async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const iso = (d) => new Date(Date.now() + d * DAY).toISOString();
  const h = await open({
    posts: [{ ...topicPost, id: '1' }, { ...topicPost, id: '2', media: '#3a6ea5, #c0d6df' }],
    saved: {
      trustedAuthors: { user_c: Date.now() - 9 * DAY },
      remoteConfig: { version: 't', body: { earlyAccessDate: iso(-3), releaseDate: iso(1), endDate: iso(30) } },
    },
  });
  const both = () => [state(h, 0), state(h, 1)];
  assert.deepEqual(both(), ['show', 'blurMedia'], '画像だけ、また隠れている');
  await press(article(h, 1), SHOW);
  await press(article(h, 1), 'この人は隠さない（自分だけ）');
  assert.deepEqual(both(), ['show', 'show']);
  await press(toast(h), '取り消す');
  assert.equal(state(h, 0), 'show', '前から出ていた投稿まで、たたまない');
  // この画像は、押す前から開いていた。閉じ直すと、押す前と同じカバーになる
  await press(article(h, 1), HIDE);
  assert.deepEqual(both(), ['show', 'blurMedia']);
});

test('傘のボタンは、投稿を判定し直しても、測った場所のまま（X のボタンに重ならない）', async () => {
  const h = await open({ posts: [wordPost] });
  const btn = () => article(h).querySelector(':scope > .sf-menu-btn');
  const first = btn();
  first.style.cssText = 'right: 88px; top: 10px;'; // カーソルを乗せたときに測って決めた場所（placeMenuButton）
  await press(article(h), SHOW);
  await press(article(h), KNOWN);
  assert.notEqual(btn(), first, 'ボタンは作り直される');
  assert.equal(btn().style.cssText, 'right: 88px; top: 10px;');
});
