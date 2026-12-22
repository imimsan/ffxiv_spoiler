// みんなのリストの受け取り（background.js の intake・doSync）と、控えの送り直し
const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./background-harness.js');

const HOUR = 3600 * 1000;
const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64');
const list = (version, spoiler, more = {}) =>
  Object.assign({ version, spoiler: enc(spoiler), related: enc([]), authors: enc([]), posts: enc([]), counts: {} }, more);
// st: { version, config, list(), report() }
const serve = (st) => (p) => {
  if (p === '/v1/version') return { status: 200, body: st.head || { list: st.version, config: st.config ? st.config.version : 0 } };
  if (p === '/v1/list') return { status: 200, body: st.list() };
  if (p === '/v1/config') return { status: 200, body: st.config };
  return st.report ? st.report() : { status: 200, body: { ok: true, reporters: 1 } };
};
// 同梱の語には本物のネタバレが入っている。試験の出力に出さないよう、一覧そのものは比べない。
// 架空の語があるかと、件数だけを見る
const NAMES = ['ヴァルド', 'ミルシェ', 'オシラセ', '白銀ノ塔'];
const summary = (list) => `${NAMES.filter((w) => list.includes(w)).join('・')}（全部で ${list.length} 語）`;
const spoilers = (h) => summary(h.SF.decode(h.data.shared.spoiler, []));
const kept = (h) => summary(Object.keys(h.SF.decode(h.data.shared.kept, {})));

test('こわれた一覧が届いたら、前の一覧のまま使う。10 分は取り直さない', async () => {
  for (const bad of [{}, { version: 8 }, list(8, ['x']) && { ...list(8, []), spoiler: 'これは base64 ではない' }, { ...list(8, []), authors: undefined }, null]) {
    const st = { version: 7, list: () => list(7, ['ヴァルド', 'ミルシェ']) };
    const h = open({ server: serve(st) });
    await h.settle();
    await h.call('sync');
    Object.assign(st, { version: 8, list: () => bad });
    for (let i = 0; i < 5; i++) {
      await h.advance(60 * 1000);
      await h.call('sync');
    }
    assert.equal(spoilers(h), 'ヴァルド・ミルシェ（全部で 2 語）');
    assert.equal(h.calls.filter((c) => c.path === '/v1/list').length, 2);
    st.list = () => list(8, ['ヴァルド', 'ミルシェ', '白銀の塔']);
    await h.advance(10 * 60 * 1000);
    await h.call('sync');
    assert.equal(spoilers(h), 'ヴァルド・ミルシェ・白銀ノ塔（全部で 3 語）', '直ったら受け取る');
  }
});

test('一覧がこわれていても、遠隔設定（緊急停止・終わりの日）は届く', async () => {
  const st = { version: 8, list: () => ({}), config: { version: 3, config: { stopped: true } } };
  const h = open({ server: serve(st) });
  await h.settle();
  await h.call('sync');
  assert.equal(h.data.remoteConfig && h.data.remoteConfig.version, 3);
});

test('版の返事がこわれていても、遠隔設定を消さない', async () => {
  const st = { version: 8, list: () => list(8, ['ヴァルド']), config: { version: 3, config: {} } };
  const h = open({ server: serve(st) });
  await h.settle();
  await h.call('sync');
  st.head = {};
  await h.advance(60 * 1000);
  await h.call('sync');
  assert.equal(h.data.remoteConfig.version, 3);
  assert.ok(!h.calls.some((c) => c.path === '/v1/list' && /undefined/.test(JSON.stringify(c))));
});

test('みんなのリストから消えた語は、1 日は隠し続ける。運営が消した語は、すぐ外す', async () => {
  const st = { version: 7, list: () => list(7, ['ヴァルド', 'ミルシェ', 'オシラセ']) };
  const h = open({ server: serve(st) });
  await h.settle();
  await h.call('sync');
  Object.assign(st, { version: 8, list: () => list(8, ['ミルシェ'], { dropped: enc(['オシラセ']) }) });
  await h.advance(60 * 1000);
  await h.call('sync');
  assert.equal(spoilers(h), 'ミルシェ（全部で 1 語）');
  assert.equal(kept(h), 'ヴァルド（全部で 1 語）');
  // あとから運営が消したときも、すぐ外す
  Object.assign(st, { version: 9, list: () => list(9, ['ミルシェ'], { dropped: enc(['オシラセ', 'ヴァルド']) }) });
  await h.advance(60 * 1000);
  await h.call('sync');
  assert.equal(kept(h), '（全部で 0 語）');
});

test('取り置きは 1 日で終わる（一覧の版が変わらなくても）。戻ってきた語は、取り置きから消える', async () => {
  const st = { version: 7, list: () => list(7, ['ヴァルド', 'ミルシェ']) };
  const h = open({ server: serve(st) });
  await h.settle();
  await h.call('sync');
  Object.assign(st, { version: 8, list: () => list(8, ['ミルシェ']) });
  await h.advance(60 * 1000);
  await h.call('sync');
  assert.equal(kept(h), 'ヴァルド（全部で 1 語）');
  await h.advance(25 * HOUR);
  await h.call('sync');
  assert.equal(kept(h), '（全部で 0 語）');
  Object.assign(st, { version: 9, list: () => list(9, ['ヴァルド', 'ミルシェ']) });
  await h.advance(60 * 1000);
  await h.call('sync');
  assert.equal(spoilers(h), 'ヴァルド・ミルシェ（全部で 2 語）');
  assert.equal(kept(h), '（全部で 0 語）');
});

test('空の一覧は、サーバーの不調とみなす（初めて受け取るときも、同梱の語を使い続ける）', async () => {
  const st = { version: 7, list: () => list(7, []) };
  const h = open({ server: serve(st) });
  await h.settle();
  await h.call('sync');
  const count = (v) => h.SF.decode(v, []).length;
  assert.ok(count(h.data.shared.spoiler) > 0);
  assert.equal(count(h.data.shared.spoiler), count(h.SF.INITIAL_LISTS.spoiler));
});

test('一覧を無関係の語であふれさせても、いま使っている語は残る', async () => {
  const st = { version: 7, list: () => list(7, ['ヴァルド', 'ミルシェ']) };
  const h = open({ server: serve(st) });
  await h.settle();
  await h.call('sync');
  const junk = Array.from({ length: 21000 }, (_, i) => 'ア' + String.fromCodePoint(0x4e00 + (i % 20000)) + (i > 19999 ? '二' : '一'));
  Object.assign(st, { version: 8, list: () => list(8, [...junk, 'ヴァルド', 'ミルシェ']) });
  await h.advance(60 * 1000);
  await h.call('sync');
  assert.equal(spoilers(h), 'ヴァルド・ミルシェ（全部で 10000 語）');
});

test('すべて初期化しても、みんなのリストと遠隔設定は残る。匿名 ID は変わる', async () => {
  const st = { version: 7, list: () => list(7, ['ヴァルド']), config: { version: 3, config: {} } };
  const h = open({ server: serve(st) });
  await h.settle();
  await h.call('sync');
  await h.call('addWord', 'ミルシェ');
  const uid = h.data.uid;
  st.list = () => ({}); // このあとサーバーは答えない
  await h.send({ type: 'resetAll' });
  await h.settle();
  assert.equal(spoilers(h), 'ヴァルド（全部で 1 語）');
  assert.equal(h.data.remoteConfig.version, 3);
  assert.equal(h.SF.decode(h.data.myWords, []).length, 0);
  assert.notEqual(h.data.uid, uid);
});

test('1 日の上限を超えた登録は、翌日に送る。届かなかった分は、今日の数に入れない', async () => {
  let mode = 200;
  const h = open({ server: serve({ version: 0, head: { list: 0, config: 0 }, report: () => ({ status: mode, body: { ok: true, reporters: 1 } }) }) });
  await h.settle();
  const w = (i) => '架空の人物名' + String.fromCodePoint(0x4e00 + i);
  for (let i = 0; i < 53; i++) await h.call('addWord', w(i));
  assert.equal(h.reports().length, 50);
  await h.advance(22 * HOUR);
  mode = 503;
  for (let i = 0; i < 60; i++) {
    await h.call('flushPending');
    await h.advance(60 * 1000);
  }
  mode = 200;
  await h.call('flushPending');
  assert.deepEqual(h.reports().slice(-3).map((r) => r.value), [50, 51, 52].map(w).map(h.SF.normalize));
  assert.equal(h.data.daily.count, 3);
});

test('控えの送り直しは、1 件でも届かなければそこでやめる。同時に頼まれても 2 度送らない', async () => {
  let mode = 503;
  const h = open({ server: serve({ version: 0, head: { list: 0, config: 0 }, report: () => ({ status: mode, body: { ok: true, reporters: 1 } }) }) });
  await h.settle();
  for (let i = 0; i < 12; i++) await h.call('addWord', '架空の人物名' + String.fromCodePoint(0x4e00 + i));
  h.calls.length = 0;
  await h.call('flushPending');
  assert.equal(h.reports().length, 1);
  mode = 200;
  h.calls.length = 0;
  await Promise.all([h.call('flushPending'), h.call('flushPending')]);
  assert.equal(h.reports().length, 12);
  assert.equal(h.SF.decode(h.data.pending, []).length, 0);
});

test('まとめて登録した語は、サーバーの答えを待たずに、全部すぐ効く。届かなければ、残りは控えたままにする', async () => {
  let answer;
  const h = open({ server: serve({ version: 0, head: { list: 0, config: 0 }, report: () => new Promise((r) => (answer = r)) }) });
  await h.settle();
  const all = h.call('addWords', ['ヴァルド', 'ミルシェ', '白銀の塔'], 'spoiler', false);
  await h.settle();
  assert.deepEqual([...h.SF.decode(h.data.myWords, []).map((w) => w.raw)], ['ヴァルド', 'ミルシェ', '白銀の塔']);
  assert.equal(h.reports().length, 1);
  answer({ status: 200, body: { ok: true, reporters: 1 } });
  await h.settle();
  answer({ status: 503, body: {} });
  const results = await all;
  assert.equal(h.reports().length, 2, '届かなければ、そこでやめる');
  assert.deepEqual(Array.from(results, (r) => [r.ok, r.word, r.reporters, r.error, !!r.queued]), [
    [true, 'ヴァルド', 1, undefined, false],
    [true, 'ミルシェ', undefined, 'offline', true],
    [true, '白銀の塔', undefined, 'offline', true],
  ]);
  assert.deepEqual([...h.SF.decode(h.data.pending, []).map((p) => p.value)], ['ミルシェ', '白銀ノ塔']);
});

test('話題の語の一覧が急に減ったときは、1 日だけ前の一覧も足して使う（一覧の版が変わらなくても、1 日で終わる）', async () => {
  const many = Array.from({ length: 12 }, (_, i) => '架空の話題' + String.fromCodePoint(0x4e00 + i));
  const st = { version: 7, list: () => list(7, ['ヴァルド'], { related: enc(many) }) };
  const h = open({ server: serve(st) });
  const related = () => h.SF.decode(h.data.shared.related, []).length;
  const pulls = () => h.calls.filter((c) => c.path === '/v1/list').length;
  await h.settle();
  await h.call('sync');
  const before = related();
  Object.assign(st, { version: 8, list: () => list(8, ['ヴァルド'], { related: enc(many.slice(0, 2)) }) });
  await h.advance(60 * 1000);
  await h.call('sync');
  assert.equal(related(), before);
  await h.advance(25 * HOUR);
  await h.call('sync');
  assert.equal(related(), 2);
  assert.equal(pulls(), 3);
  await h.call('sync');
  assert.equal(pulls(), 3, '外したあとは、版が変わるまで取り直さない');
});

test('ありふれた言葉は、このパソコンだけに登録する（取り消しも送らない）。本人が選べば、みんなにも送る', async () => {
  const h = open({ server: serve({ version: 0, head: { list: 0, config: 0 } }) });
  await h.settle();
  const r = await h.call('addWord', 'ました');
  assert.ok(r.common && r.local);
  assert.equal(h.reports().length, 0);
  await h.send({ type: 'removeMyWord', value: 'ました', kind: 'spoiler' });
  await h.settle();
  assert.equal(h.reports().length, 0);
  const s = await h.call('addWord', 'ました', 'spoiler', { share: true });
  assert.ok(!s.common);
  assert.ok(s.asked, '人数がそろっても、開発者が確かめるまで配らない（画面で、そう伝える）');
  assert.ok(!(await h.call('addWord', 'ヴァルドの話', 'spoiler', { share: true })).asked, 'ふつうの語は、人数がそろえば配る');
  assert.equal(h.reports().length, 2);
  assert.ok(!h.SF.isEveryday('ヴァルド') && !h.SF.isEveryday('白銀の塔'));
  // みんなにも送った語を、もう一度ふつうに登録し直しても「このパソコンだけ」には戻らない（戻すと、取り消しても票が残る）
  const again = await h.call('addWord', 'ました');
  assert.ok(again.ok && !again.common && !again.local);
  await h.send({ type: 'removeMyWord', value: 'ました', kind: 'spoiler' });
  await h.settle();
  assert.equal(h.reports().at(-1).action, 'retract');
});

test('登録ページから: ありふれた言葉を「みんなにも登録する」にできるのは、1 語ずつ選んだときだけ', async () => {
  const h = open({ server: serve({ version: 0, head: { list: 0, config: 0 } }) });
  await h.settle();
  const site = (msg, origin = h.SF.CONFIG.SITE_ORIGINS[0]) => new Promise((done) => h.listeners.external[0](msg, { origin }, done));
  const all = await site({ type: 'addWords', words: ['ました', 'ヴァルドの話'], kind: 'spoiler', share: true });
  assert.ok(all.results[0].common, 'まとめて渡された語には付けない');
  assert.deepEqual(h.reports().map((r) => r.value), [h.SF.normalize('ヴァルドの話')]);
  const one = await site({ type: 'addWords', words: ['ました'], kind: 'spoiler', share: true });
  assert.ok(one.results[0].ok && !one.results[0].common);
  assert.equal(h.reports().length, 2);
  assert.equal((await site({ type: 'addWords', words: ['ヴァルド'] }, 'https://example.com')).error, 'forbidden');
});
