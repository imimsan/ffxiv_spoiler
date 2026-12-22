// 1 日の上限（50 件）を超えた分を、日をまたいで送りきるか。語の配布が終わったあとに、何を送り、何を聞くか
const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./background-harness.js');

const OK = { status: 200, body: { ok: true, reporters: 1, published: false } };
const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2027-02-20T03:00:00Z');
const version = { status: 200, body: { list: 1, config: 0 } };
const server = (p) => (p === '/v1/version' ? version : OK);
const data = () => ({ shared: { version: 1 } });
const waiting = (h) => JSON.parse(JSON.stringify(h.SF.decode(h.data.pending, [])));
const votes = (h, from = 0) => h.reports().slice(from).map((r) => [r.kind, r.value, r.action]);
// 控えは 1 回に 20 件ずつ送る（X を見ているあいだの確認のたびに続きを送る）
const syncAll = async (h) => {
  for (let i = 0; i < 6; i++) await h.send({ type: 'syncNow' });
};

test('1 日の上限を超えた登録は捨てずに、1 日 50 語ずつ送りきる。取り消した語は送らない', async () => {
  const h = open({ now: START, server, data: data() });
  for (let i = 1; i <= 120; i++) {
    const r = await h.send({ type: 'addWord', value: `ヴァルドの話 その${i}` });
    assert.equal(r.ok, true);
    assert.equal(!!r.later, i > 50);
  }
  assert.equal(h.reports().length, 50);
  assert.equal(waiting(h).length, 70);
  const mine = await h.send({ type: 'listMyWords' });
  assert.equal(mine.words.filter((w) => w.later).length, 70, '自分の語の一覧に「明日から送ります」と出せる');
  await h.send({ type: 'removeMyWord', value: 'ヴァルドの話 その120', kind: 'spoiler' });
  await h.advance(DAY);
  await syncAll(h);
  assert.equal(h.reports().filter((r) => r.action === 'add').length, 100, '2 日目は 50 語まで');
  await h.advance(DAY);
  await syncAll(h);
  const adds = h.reports().filter((r) => r.action === 'add').map((r) => r.value);
  assert.equal(adds.length, 119, '3 日目に残りを送る');
  assert.equal(new Set(adds).size, 119, '二重に送らない');
  assert.ok(!adds.some((v) => v.endsWith('120')), '取り消した語は送らない');
  assert.equal(waiting(h).length, 0);
});

test('上限を使い切ったあとの「間違い」「見えた」「FF14 勢に登録」も、翌日に送る。取り消した分は送らない', async () => {
  const h = open({ now: START, server, data: Object.assign(data(), { daily: { day: '2027-02-20', count: 50 } }) });
  await h.send({ type: 'reportWrong', words: ['ミルシェ'] });
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: true });
  await h.send({ type: 'hidePost', id: '101' });
  await h.send({ type: 'hidePost', id: '102' });
  await h.send({ type: 'reportPostWrong', id: '103' });
  await h.send({ type: 'reportPostWrong', id: '104' });
  await h.send({ type: 'unhidePost', id: '102' });
  await h.send({ type: 'undoPostWrong', id: '104' });
  await h.advance(60 * 1000);
  await h.send({ type: 'syncNow' });
  assert.equal(h.reports().length, 0, '同じ日のうちは送らない');
  await h.advance(DAY);
  await syncAll(h);
  assert.deepEqual(votes(h).sort(), [['author', 'someone', 'add'], ['post', '101', 'add'], ['post', '103', 'wrong'], ['spoiler', 'ミルシェ', 'wrong']]);
});

test('「隠しすぎ（みんなに報告）」を取り消すと、送った票を取り下げる。回数も元に戻る', async () => {
  const h = open({ now: START, server, data: data() });
  await h.send({ type: 'reportOverhide' });
  await h.send({ type: 'reportPostWrong', id: '103' });
  await h.send({ type: 'undoPostWrong', id: '103' });
  assert.deepEqual(votes(h), [['post', '103', 'wrong'], ['post', '103', 'retract']]);
  assert.equal(h.data.metrics.reports.overhide, 0);
  assert.equal((await h.send({ type: 'undoPostWrong', id: 'x' })).ok, false);
});

test('FF14の話題の語は、このパソコンだけに登録する（ネタバレ語として配ると、話題の投稿がまるごと隠れてしまう）', async () => {
  const h = open({ now: START, server, data: data() });
  h.data.shared.related = h.SF.encode(['カクウノ話題']);
  const r = await h.send({ type: 'addWordHeld', value: 'かくうの話題' });
  assert.ok(r.common && r.local);
  await h.advance(60 * 1000);
  assert.equal(h.reports().length, 0);
  assert.ok((await h.send({ type: 'addWordHeld', value: 'かくうの話題', share: true })).held);
  await h.advance(60 * 1000);
  assert.deepEqual(votes(h), [['spoiler', 'カクウノ話題', 'add']]);
});

// 遠隔設定の終わりの日を変えられるサーバー
const dated = (endDate) => {
  const st = { endDate, asked: 0 };
  st.server = (p) => {
    const v = Math.floor(Date.parse(st.endDate) / 1000);
    if (p === '/v1/version') st.asked++;
    return p === '/v1/version' ? { status: 200, body: { list: 1, config: v } } : p === '/v1/config' ? { status: 200, body: { ok: true, version: v, config: { endDate: st.endDate } } } : OK;
  };
  return st;
};

test('語の配布が終わったら、登録も報告も計測も送らず、このパソコンだけで使う。傘はひらいたまま', async () => {
  const st = dated('2027-03-23T00:00:00+09:00');
  const h = open({ now: Date.parse('2027-03-25T00:00:00Z'), server: st.server, data: Object.assign(data(), { settings: { level: 3, levelChosen: true, sendMetrics: true } }) });
  await h.send({ type: 'syncNow' });
  h.calls.length = 0;
  const r = await h.send({ type: 'addWordHeld', value: 'ヴァルドの正体' });
  assert.deepEqual([r.ok, r.local, r.error, !!r.common], [true, true, 'ended', false]);
  await h.send({ type: 'reportWrong', words: ['ミルシェ'] });
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: true });
  await h.send({ type: 'hidePost', id: '101' });
  await h.alarm('metrics');
  await h.advance(DAY);
  await h.send({ type: 'removeMyWord', value: 'ヴァルドの正体' });
  assert.deepEqual(h.calls.map((c) => c.path).filter((p) => p !== '/v1/version'), []);
  assert.equal(waiting(h).length, 0, '送らない分は、控えにも残さない');
  assert.equal(h.alarms.get('sync').periodInMinutes, 24 * 60, '更新の確認は 1 日に 1 回');
  const s = await h.send({ type: 'getStatus' });
  assert.deepEqual([s.level, s.stop], [3, null]);
});

test('終わりの日を書き間違えて配っても、直せば、また送れるようになる', async () => {
  const st = dated('2027-02-01T00:00:00+09:00'); // 本当は 2027-03-23。まちがえて過去の日を配った
  const h = open({ now: START, server: st.server, data: data() });
  await h.send({ type: 'syncNow' });
  await h.send({ type: 'addWord', value: 'ヴァルドの正体' });
  assert.equal(h.reports().length, 0);
  st.endDate = '2027-03-23T00:00:00+09:00';
  await h.alarm('sync');
  assert.equal(h.alarms.get('sync').periodInMinutes < 24 * 60, true);
  await h.send({ type: 'addWord', value: '白銀の塔' });
  assert.deepEqual(votes(h), [['spoiler', '白銀ノ塔', 'add']]);
});

test('終わりの日から 30 日を過ぎたら、更新の確認もやめる', async () => {
  const st = dated('2027-03-23T00:00:00+09:00');
  const h = open({ now: Date.parse('2027-04-20T00:00:00Z'), server: st.server, data: data() });
  await h.send({ type: 'syncNow' });
  assert.equal(st.asked, 1);
  await h.advance(5 * DAY);
  for (const f of h.listeners.startup) f();
  await h.settle();
  await h.alarm('sync');
  assert.equal(st.asked, 1);
  assert.equal(h.alarms.has('sync') || h.alarms.has('metrics'), false);
});
