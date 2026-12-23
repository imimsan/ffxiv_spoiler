// 「この人は隠さない」（自分だけ）。外すのは「話題の語」と「FF14 をしている人だから」の 2 つの理由だけで、
// ネタバレ語・断り書き・報告・引用した人・始まったあとの画像・がっちりの約束は、そのまま残る
const test = require('node:test');
const assert = require('node:assert/strict');
const SF = require('./load-shared.js');
const { open } = require('./background-harness.js');

const N = SF.normalize;
const NOW = Date.now();
const DAY = 86400000;
const ctx = (over = {}) => ({
  level: 3,
  spoilerWords: [N('ヴァルド')],
  relatedWords: [N('ファイナル傘')],
  ignoredWords: new Set(),
  sharedAuthors: new Set(['friend', 'other_ff']),
  manualAuthors: {},
  trustedAuthors: { friend: NOW },
  startTime: NOW + 30 * DAY,
  worlds: ['Tiamat'],
  relatedPostCount: () => 0,
  cache: new Map(),
  ...over,
});
const judge = (o, over) => {
  const r = SF.judge(Object.assign({ id: '1', handle: 'friend', displayName: 'とも', hasMedia: false, rawText: o.t || '' }, o, { text: N(o.t || '') }), ctx(over));
  return [r.action, r.reason || ''].join(':') + (r.again ? ':again' : '');
};
const TOPIC = 'ファイナル傘やってる';

test('隠さない人の話題と画像は出す。ほかの人は、これまでどおり', () => {
  assert.equal(judge({ t: TOPIC }), 'show:');
  assert.equal(judge({ t: TOPIC, hasMedia: true }), 'show:');
  assert.equal(judge({ hasMedia: true }, { level: 4 }), 'show:');
  assert.equal(judge({ t: TOPIC, handle: 'other_ff' }), 'hide:related');
  assert.equal(judge({ hasMedia: true, handle: 'other_ff' }), 'blurMedia:author');
});

test('ネタバレ語・断り書き・報告・自分で隠した投稿は、隠さない人のものでも隠す', () => {
  assert.equal(judge({ t: 'ヴァルドが…' }), 'hide:spoiler');
  assert.equal(judge({ t: '以下ネタバレ\nあの人が' }), 'hide:care');
  assert.equal(judge({}, { sharedHidden: new Set(['1']) }), 'hide:reported');
  assert.equal(judge({}, { manualHidden: new Set(['1']) }), 'hide:manual');
});

test('引用: 引用元も「隠さない人」のときだけ効く。引用元だけが「隠さない人」なら、その人は理由にしない', () => {
  assert.equal(judge({ t: TOPIC, quotedId: '9', quotedHandle: 'other_ff', hasMedia: true }), 'hide:related', '引用元がほかの人なら隠す');
  assert.equal(judge({ quotedId: '9', quotedHandle: 'other_ff', hasMedia: true }), 'blurMedia:author');
  assert.equal(judge({ t: TOPIC, quotedId: '9' }), 'hide:related', '引用元がだれか分からないときも隠す');
  assert.equal(judge({ t: TOPIC, quotedId: '9', quotedHandle: 'other_ff', hasMedia: true }, { trustedAuthors: { friend: NOW, other_ff: NOW } }), 'show:');
  assert.equal(judge({ handle: 'nobody', quotedId: '9', quotedHandle: 'friend', hasMedia: true }), 'show:', '隠さない人を引用した、ふつうの人の投稿');
  assert.equal(judge({ handle: 'nobody', t: TOPIC, quotedId: '9', quotedHandle: 'friend' }), 'hide:related');
});

test('リポスト: 隠さない人が流した投稿は、流したことを理由にしない。隠さない人の投稿は、だれが流しても出す', () => {
  assert.equal(judge({ handle: 'nobody', repostedBy: 'friend', hasMedia: true }), 'show:');
  assert.equal(judge({ handle: 'nobody', repostedBy: 'other_ff', hasMedia: true }), 'blurMedia:author');
  assert.equal(judge({ repostedBy: 'other_ff', hasMedia: true }, { level: 4 }), 'show:');
});

test('始まったら、前に選んだ人の画像はもう一度隠す（文は出す）。始まってから選び直した人の画像は出す', () => {
  const started = { startTime: NOW - DAY };
  const before = { ...started, trustedAuthors: { friend: NOW - 9 * DAY } };
  assert.equal(judge({ t: TOPIC }, before), 'show:');
  assert.equal(judge({ hasMedia: true }, before), 'blurMedia:author:again');
  assert.equal(judge({ t: TOPIC, hasMedia: true }, { ...before, level: 4 }), 'blurMedia:author:again', 'まるごとは隠さない');
  assert.equal(judge({ hasMedia: true }, started), 'show:', '始まってから選び直した');
  // FF14 をしていない人と報告した人: 始まったあとも、話題の語のない画像は出す
  const notPlayer = { ...before, manualAuthors: { friend: false } };
  assert.equal(judge({ hasMedia: true }, notPlayer), 'show:');
  assert.equal(judge({ t: TOPIC, hasMedia: true }, notPlayer), 'blurMedia:author:again');
});

test('がっちりでは、隠さない人の画像も隠す（だれの画像も隠す約束）。文は出す', () => {
  assert.equal(judge({ hasMedia: true }, { level: 5 }), 'blurMedia:mediaAll');
  assert.equal(judge({ t: TOPIC, hasMedia: true }, { level: 5 }), 'blurMedia:mediaAll');
  assert.equal(judge({ t: TOPIC }, { level: 5 }), 'show:');
});

test('自分で FF14 勢に登録した人には効かない', () => {
  assert.equal(judge({}, { manualAuthors: { friend: true } }), 'hide:author');
});

test('保存: 隠さない人にしても、サーバーには何も送らない。登録・報告していた票だけ取り下げる。1 人はどちらか 1 つ', async () => {
  const at = Date.parse('2026-12-22T03:00:00Z');
  const h = open({ now: at, server: () => ({ status: 200, body: { ok: true, reporters: 1, published: false } }) });
  const plain = (x) => JSON.parse(JSON.stringify(x));
  assert.equal((await h.send({ type: 'setTrusted', handle: '@Friend', on: true })).ok, true);
  assert.deepEqual(plain(h.data.trustedAuthors), { friend: at }, '選んだ時刻を控える');
  assert.equal(h.reports().length, 0);
  assert.equal((await h.send({ type: 'setTrusted', handle: 'だめな名前', on: true })).ok, false);
  // 登録すると、隠さない人からは外れる
  await h.send({ type: 'setAuthor', handle: 'friend', isFF14: true });
  assert.deepEqual(plain(h.data.trustedAuthors), {});
  await h.advance(9000); // 登録は 8 秒待ってから送る
  // 登録していた人を隠さない人にすると、送った票は取り下げる
  await h.send({ type: 'setTrusted', handle: 'friend', on: true });
  assert.deepEqual(plain(h.data.manualAuthors), {});
  // FF14 をしていない人だと報告しても、隠さない人のまま。隠すように戻すと、報告も取り下げる
  await h.send({ type: 'setAuthor', handle: 'friend', isFF14: false });
  assert.deepEqual([plain(h.data.manualAuthors), Object.keys(h.data.trustedAuthors)], [{ friend: false }, ['friend']]);
  await h.send({ type: 'setTrusted', handle: 'friend', on: false });
  assert.deepEqual([plain(h.data.manualAuthors), plain(h.data.trustedAuthors)], [{}, {}]);
  assert.deepEqual(h.reports().map((r) => r.action), ['add', 'retract', 'wrong', 'retract']);
});

test('保存: 「隠さない」の取り消しは、押す前に戻す（前に選んだ日付も、「FF14 をしていない人」の報告も残す）', async () => {
  const at = Date.parse('2027-02-20T03:00:00Z');
  const before = at - 9 * 24 * 60 * 60 * 1000;
  const h = open({ now: at, data: { trustedAuthors: { friend: before }, manualAuthors: { friend: false, other: false } }, server: () => ({ status: 200, body: { ok: true, reporters: 1, published: false } }) });
  const plain = (x) => JSON.parse(JSON.stringify(x));
  await h.send({ type: 'setTrusted', handle: 'friend', on: true });
  assert.deepEqual(plain(h.data.trustedAuthors), { friend: at });
  await h.send({ type: 'setTrusted', handle: 'friend', on: false, undo: { since: before } });
  await h.send({ type: 'setTrusted', handle: 'other', on: true });
  await h.send({ type: 'setTrusted', handle: 'other', on: false, undo: { since: 0 } });
  assert.deepEqual([plain(h.data.trustedAuthors), plain(h.data.manualAuthors)], [{ friend: before }, { friend: false, other: false }]);
  await h.advance(9000);
  assert.equal(h.reports().length, 0);
});
