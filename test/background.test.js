// 背景（background.js）の保存と送信の試験。サーバーと時計はまねたもの（test/background-harness.js）
const test = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('./background-harness.js');

const OK = { status: 200, body: { ok: true, reporters: 1, published: false } };
// background.js は別の世界（vm）で動くので、その値は比べる前に写す
const plain = (v) => JSON.parse(JSON.stringify(v));
const words = (h, key) => plain(h.SF.decode(h.data[key], []));

test('匿名 ID は、同時に何度呼ばれても 1 つしか作らない', async () => {
  const h = open({ server: () => OK });
  const ids = await Promise.all([h.call('getUid'), h.call('getUid'), h.call('getUid')]);
  assert.equal(new Set(ids).size, 1);
  assert.equal(ids[0], h.data.uid);
  await Promise.all([h.send({ type: 'addWord', value: 'ヴァルド' }), h.send({ type: 'setAuthor', handle: 'someone', isFF14: true })]);
  assert.deepEqual([...new Set(h.reports().map((r) => r.uid))], [h.data.uid]);
});

test('サーバーの設定が消えたら、同梱の初期値に戻り、同期も最後まで進む', async () => {
  const h = open({
    data: { shared: { version: 5 }, remoteConfig: { version: 3, body: { defaultLevel: 1 } } },
    server: (p) => (p === '/v1/version' ? { status: 200, body: { list: 5, config: 0 } } : OK),
  });
  const r = await h.send({ type: 'syncNow' });
  assert.equal(r.syncResult.ok, true, '「サーバーにつながらない」と出さない');
  assert.equal('remoteConfig' in h.data, false);
  assert.ok(h.data.syncInfo.checkedAt);
});

test('自動で FF14 勢になる回数を遠隔設定で増やしても、その回数まで数える', async () => {
  const h = open({ data: { remoteConfig: { version: 1, body: { autoRelatedPosts: 5 } } } });
  for (let i = 1; i <= 7; i++) await h.send({ type: 'relatedPost', handle: 'someone', id: String(i) });
  await h.advance(4000);
  assert.deepEqual(plain(h.data.authorStats), { someone: ['1', '2', '3', '4', '5'] });
});

test('FF14 勢の登録は 8 秒待ってから送る。待っているあいだに取り消せば、その人の ID は送らない', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'setAuthor', handle: '@SomeOne', isFF14: true });
  assert.deepEqual(plain(h.data.manualAuthors), { someone: true }, 'この画面ではすぐ隠す');
  await h.advance(3000);
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: null });
  await h.advance(20000);
  assert.equal(h.reports().length, 0);
  assert.deepEqual(plain(h.data.manualAuthors), {});
  assert.equal(words(h, 'pending').length, 0);
});

test('FF14 勢の登録を取り消したら、みんなのリストへの票も取り下げる', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'setAuthor', handle: '@SomeOne', isFF14: true });
  await h.advance(9000);
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: null });
  assert.deepEqual(h.reports().map((r) => [r.kind, r.value, r.action]), [
    ['author', 'someone', 'add'],
    ['author', 'someone', 'retract'],
  ]);
  assert.deepEqual(plain(h.data.manualAuthors), {});
  // もともと登録していない人の取り消しは、何も送らない
  await h.send({ type: 'setAuthor', handle: 'another', isFF14: null });
  assert.equal(h.reports().length, 2);
});

test('1 日の上限に当たった取り消しは捨てずに、日付が変わってから送り直す', async () => {
  let limited = true;
  const h = open({
    now: Date.parse('2026-12-22T20:00:00Z'),
    server: (p) => (p === '/v1/report' && limited ? { status: 429, body: { ok: false, error: 'rate_limited' } } : p === '/v1/version' ? { status: 200, body: { list: 1, config: 0 } } : OK),
    data: { shared: { version: 1 } },
  });
  h.data.myWords = h.SF.encode([
    { v: 'ヴァルド', raw: 'ヴァルド', kind: 'spoiler', t: 1 },
    { v: 'ミルシェ', raw: 'ミルシェ', kind: 'spoiler', t: 1 },
  ]);
  for (const value of ['ヴァルド', 'ミルシェ']) await h.send({ type: 'removeMyWord', value });
  assert.equal(words(h, 'myWords').length, 0, '手元からはすぐ消える');
  assert.equal(words(h, 'pending').length, 2, '送り直すために控える');
  const before = h.reports().length;
  await h.advance(60 * 60 * 1000);
  await h.send({ type: 'syncNow' });
  assert.equal(h.reports().length, before, '同じ日のうちは送り直さない');
  limited = false;
  await h.advance(4 * 60 * 60 * 1000);
  await h.send({ type: 'syncNow' });
  assert.deepEqual(h.reports().slice(before).map((r) => [r.value, r.action]), [['ヴァルド', 'retract'], ['ミルシェ', 'retract']]);
  assert.equal(words(h, 'pending').length, 0);
});

test('控えを送り直している途中で上限に当たったら、残りはまとめて翌日に回す', async () => {
  let left = 1;
  const h = open({
    server: (p) => {
      if (p === '/v1/version') return { status: 200, body: { list: 1, config: 0 } };
      return left-- > 0 ? OK : { status: 429, body: { ok: false, error: 'rate_limited' } };
    },
    data: { shared: { version: 1 } },
  });
  h.data.pending = h.SF.encode(['あああ', 'いいい', 'ううう', 'えええ'].map((v) => ({ kind: 'spoiler', value: v, action: 'retract' })));
  await h.send({ type: 'syncNow' });
  assert.equal(h.reports().length, 2, '上限に当たったら、そのあとは送らない');
  const rest = words(h, 'pending');
  assert.deepEqual(rest.map((p) => p.value), ['いいい', 'ううう', 'えええ']);
  assert.ok(rest.every((p) => p.dueAt > h.now()));
});

test('サーバーが答えないときの報告は控えて、つながったら送る', async () => {
  let up = false;
  const h = open({
    server: (p) => {
      if (!up) throw new Error('offline');
      return p === '/v1/version' ? { status: 200, body: { list: 1, config: 0 } } : OK;
    },
    data: { shared: { version: 1 } },
  });
  const r = await h.send({ type: 'addWord', value: 'ヴァルド' });
  assert.equal(r.queued, true);
  up = true;
  await h.send({ type: 'syncNow' });
  assert.equal(words(h, 'pending').length, 0);
  assert.deepEqual(h.reports().slice(-1).map((x) => [x.value, x.action]), [['ヴァルド', 'add']]);
});

test('報告は、控えてから送る（送っている途中でブラウザーが閉じても、なくならない）', async () => {
  const kept = [];
  const server = (p) => {
    if (p === '/v1/report') kept.push(words(h, 'pending').map((x) => `${x.value} ${x.action}`).join());
    return OK;
  };
  const h = open({ server });
  await h.send({ type: 'addWord', value: 'ヴァルド' });
  await h.send({ type: 'removeMyWord', value: 'ヴァルド' });
  assert.deepEqual(kept, ['ヴァルド add', 'ヴァルド retract']);
  assert.equal(words(h, 'pending').length, 0, '答えが来たら、控えから外す');
  // 途中で閉じたときに残る控え。次の同期で送る
  h.data.pending = h.SF.encode([{ n: 'a', kind: 'spoiler', value: 'ミルシェ', action: 'add', sent: 1 }]);
  await h.call('flushPending');
  assert.deepEqual(kept.slice(2), ['ミルシェ add']);
});

test('登録を送っている途中や、答えだけが届かなかったあとに取り消しても、サーバーに票を残さない', async () => {
  const votes = new Set(); // サーバーに残る票
  let answer = () => OK;
  const h = open({
    server: (p, b) => {
      if (p !== '/v1/report') return OK;
      votes[b.action === 'retract' ? 'delete' : 'add'](b.value);
      return answer();
    },
  });
  // 送っている途中。前の答えを待ってから、取り下げを送る（順が入れ替わらないように）
  let arrive;
  answer = () => new Promise((r) => (arrive = () => r(OK)));
  await h.send({ type: 'addWordHeld', value: 'ヴァルド' });
  await h.advance(8500);
  assert.deepEqual([...votes], ['ヴァルド']);
  const undo = h.send({ type: 'removeMyWord', value: 'ヴァルド' });
  await h.settle();
  assert.equal(h.reports().length, 1);
  answer = () => OK;
  arrive();
  await undo;
  assert.deepEqual([...votes], []);
  // 答えだけが届かなかった
  answer = () => Promise.reject(new Error('lost'));
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: true });
  await h.advance(8500);
  assert.deepEqual([...votes], ['someone']);
  answer = () => OK;
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: null });
  assert.deepEqual([...votes], []);
  assert.equal(words(h, 'pending').length, 0);
});

test('送れなかった登録を取り消したとき、取り下げを送るのは、サーバーに届いているかもしれないときだけ', async () => {
  // 1 日の上限で断られた登録は、届いていない
  const full = open({ server: () => ({ status: 429, body: { ok: false, error: 'rate_limited' } }) });
  await full.send({ type: 'addWord', value: 'ヴァルド' });
  await full.send({ type: 'removeMyWord', value: 'ヴァルド' });
  assert.deepEqual(full.reports().map((r) => r.action), ['add']);
  assert.equal(words(full, 'pending').length, 0);
  // 以前の版が控えた登録は、答えだけが届かなかったのかもしれない
  const old = open({ server: () => OK });
  old.data.myWords = old.SF.encode([{ v: 'ヴァルド', raw: 'ヴァルド', kind: 'spoiler', t: 1 }]);
  old.data.pending = old.SF.encode([{ kind: 'spoiler', value: 'ヴァルド', action: 'add' }]);
  await old.send({ type: 'removeMyWord', value: 'ヴァルド' });
  assert.deepEqual(old.reports().map((r) => r.action), ['retract']);
});

test('時計を戻しても、X からの確認を何時間も止めない', async () => {
  const h = open({ server: () => ({ status: 200, body: { list: 1, config: 0 } }), data: { shared: { version: 1 } } });
  h.session.lastCheck = h.now() + 9 * 60 * 60 * 1000;
  assert.equal((await h.send({ type: 'check' })).skipped, undefined);
  assert.equal((await h.send({ type: 'check' })).skipped, 'throttled', 'ふだんは間隔を空ける');
});

test('すべて消すと、設定だけを残して消え、匿名 ID も作り直す', async () => {
  const h = open({ server: () => OK, data: { settings: { level: 5, levelChosen: true, sendMetrics: false }, uid: '00000000-0000-4000-8000-000000000001' } });
  await h.send({ type: 'addWord', value: 'ヴァルド' });
  // 数えかけの記録が、消したあとに書き戻されない
  await h.send({ type: 'relatedPost', handle: 'someone', id: '1' });
  await h.send({ type: 'resetAll' });
  await h.advance(5000);
  assert.deepEqual(plain(h.data.settings), { level: 5, levelChosen: true, sendMetrics: false });
  assert.equal(h.data.myWords, undefined);
  assert.equal(h.data.authorStats, undefined);
  assert.notEqual(h.data.uid, '00000000-0000-4000-8000-000000000001');
});

test('「この語は間違い」は、確認なしですぐ効き、取り消すと元どおりになる', async () => {
  const h = open({ server: () => OK });
  h.data.ignoredWords = h.SF.encode(['マエノ語']);
  await h.send({ type: 'reportWrong', words: ['ヴァルド', 'マエノ語'] });
  assert.deepEqual(words(h, 'ignoredWords'), ['マエノ語', 'ヴァルド']);
  await h.send({ type: 'undoWrong', words: ['ヴァルド', 'マエノ語'] });
  assert.deepEqual(words(h, 'ignoredWords'), ['マエノ語'], '前から外していた語は外したまま');
  assert.deepEqual(h.reports().map((r) => [r.kind, r.value, r.action]), [
    ['spoiler', 'ヴァルド', 'wrong'],
    ['spoiler', 'マエノ語', 'wrong'],
    ['spoiler', 'ヴァルド', 'retract'],
    ['spoiler', 'マエノ語', 'retract'],
  ]);
  assert.equal(h.data.metrics.reports.wrongWord, 0);
  // 2 度目は何もしない
  assert.equal((await h.send({ type: 'undoWrong', words: ['ヴァルド'] })).ok, false);
});

test('2 つのタブで続けて「この語は間違い」にしても、取り消しは、押したほうの語にだけ効く', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'reportWrong', words: ['ヴァルド'] });
  await h.send({ type: 'reportWrong', words: ['ミルシェ'] });
  assert.equal((await h.send({ type: 'undoWrong', words: ['ヴァルド'] })).ok, true);
  assert.deepEqual(words(h, 'ignoredWords'), ['ミルシェ']);
  assert.deepEqual(h.reports().slice(2).map((r) => [r.value, r.action]), [['ヴァルド', 'retract']]);
  assert.equal((await h.send({ type: 'undoWrong', words: ['ミルシェ'] })).ok, true);
  assert.deepEqual(words(h, 'ignoredWords'), []);
});

test('自分で登録した語を「間違い」にして取り消すと、登録も票も戻る', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'addWord', value: 'ヴァルド' });
  const mine = words(h, 'myWords');
  await h.send({ type: 'reportWrong', words: ['ヴァルド'] });
  assert.deepEqual(words(h, 'myWords'), []);
  await h.send({ type: 'undoWrong', words: ['ヴァルド'] });
  assert.deepEqual(words(h, 'myWords'), mine);
  assert.deepEqual(h.reports().map((r) => r.action), ['add', 'wrong', 'add']);
});

test('同じ語で隠れていた別の投稿でも「間違い」を押してから取り消すと、その語でまた隠す（登録も票も戻る）', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'addWord', value: 'ヴァルド' });
  const mine = words(h, 'myWords');
  await h.send({ type: 'reportWrong', words: ['ヴァルド'] });
  await h.send({ type: 'reportWrong', words: ['ヴァルド'] });
  await h.send({ type: 'undoWrong', words: ['ヴァルド'] });
  assert.deepEqual([words(h, 'ignoredWords'), words(h, 'myWords')], [[], mine]);
  assert.equal(h.reports().at(-1).action, 'add');
});

test('「間違い」のあとで登録し直した語は、取り消しを押しても、登録も票も残す', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'reportWrong', words: ['ヴァルド'] });
  await h.send({ type: 'addWord', value: 'ヴァルド' });
  await h.send({ type: 'undoWrong', words: ['ヴァルド'] });
  assert.deepEqual(words(h, 'myWords').map((w) => w.v), ['ヴァルド']);
  assert.equal(h.reports().at(-1).action, 'add');
});

test('濁点を別の字で書いた語（ウ゛）も、登録・取り消しができる', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'addWord', value: 'ウ゛ァルド' });
  assert.deepEqual(words(h, 'myWords').map((w) => w.v), ['ヴァルド']);
  assert.equal((await h.send({ type: 'removeMyWord', value: 'ウ゛ァルド' })).removed, 1);
  assert.deepEqual(h.reports().map((r) => [r.value, r.action]), [['ヴァルド', 'add'], ['ヴァルド', 'retract']]);
});

// 0.2.5 は、「ウ」と濁点に分かれたまま保存していた。そのままだと、隠すほうには効くのに、「この語は間違い」や登録し直しでは別の語とみていた
test('更新したら、以前の版が分かれた濁点（ウ゛）のまま控えた語も、同じ語としてあつかう', async () => {
  const old = 'ヴァルド'.normalize('NFD');
  const word = (v, kind = 'spoiler') => ({ v, kind, t: 1 });
  const h = open({ server: () => OK });
  h.data.myWords = h.SF.encode([word(old), word('ミルシェ'), word('ヴァルド'), word(old, 'related')]);
  h.data.ignoredWords = h.SF.encode([old, 'ネコ']);
  h.data.knownWords = h.SF.encode([{ v: old, t: 5 }]);
  for (const f of h.listeners.installed) f({ reason: 'update' });
  await h.settle();
  assert.deepEqual(words(h, 'myWords').map((w) => `${w.kind} ${w.v}`), ['spoiler ヴァルド', 'spoiler ミルシェ', 'related ヴァルド']);
  assert.deepEqual([words(h, 'ignoredWords'), words(h, 'knownWords')], [['ヴァルド', 'ネコ'], [{ v: 'ヴァルド', t: 5 }]]);
  await h.send({ type: 'reportWrong', words: ['ヴァルド'] });
  assert.deepEqual(words(h, 'myWords').map((w) => w.v), ['ミルシェ']);
  // 直すところがなければ、書き直さない（書くたびに、開いている X のタブが読み直す）
  const seen = [];
  h.chrome.storage.onChanged.addListener((c) => seen.push(...Object.keys(c)));
  for (const f of h.listeners.installed) f({ reason: 'update' });
  await h.settle();
  assert.deepEqual(seen.filter((k) => /Words$/.test(k)), []);
});

test('「ネタバレが見えた」は 8 秒待ってから送る。待っているあいだに取り消せば、票は出ない', async () => {
  const h = open({ server: () => OK, data: { manualHidden: ['5'] } });
  await h.send({ type: 'hidePost', id: '901' });
  assert.deepEqual(plain(h.data.manualHidden), ['5', '901'], '手元ではすぐに隠れる');
  await h.advance(5000);
  assert.deepEqual(h.reports(), [], 'まだ送っていない');
  await h.send({ type: 'unhidePost', id: '901' });
  assert.deepEqual(plain(h.data.manualHidden), ['5']);
  await h.advance(20000);
  assert.deepEqual(h.reports(), [], '取り消したので、送らない');
  assert.equal((await h.send({ type: 'unhidePost', id: '999' })).ok, false);
});

test('「ネタバレが見えた」を送ったあとの取り消しは、票を取り下げる', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'hidePost', id: '901' });
  await h.advance(9000);
  assert.deepEqual(h.reports().map((r) => [r.kind, r.value, r.action]), [['post', '901', 'add']]);
  await h.send({ type: 'unhidePost', id: '901' });
  assert.deepEqual(plain(h.data.manualHidden), []);
  assert.deepEqual(h.reports().map((r) => [r.kind, r.value, r.action]), [['post', '901', 'add'], ['post', '901', 'retract']]);
});

test('「この語を外す」は、まとめて戻せる', async () => {
  const h = open();
  await h.send({ type: 'markKnown', words: ['ヴァルド', 'ミルシェ', 'ホカノ語'] });
  await h.send({ type: 'unmarkKnown', value: ['ヴァルド', 'ミルシェ'] });
  assert.deepEqual(words(h, 'knownWords').map((w) => w.v), ['ホカノ語']);
  await h.send({ type: 'unmarkKnown', value: 'ホカノ語' });
  assert.deepEqual(words(h, 'knownWords'), []);
});

// ---- ツールバーの傘 ----
const lastIcon = (h) => {
  const i = h.icons.filter((x) => x.path).pop();
  return i && plain(i.path)[16];
};
const lastTitle = (h) => h.icons.filter((x) => x.title).pop().title;

test('ツールバーの傘: 閉じているあいだは閉じた傘になり、ひらくと戻る', async () => {
  const h = open({ data: { settings: { level: 5, levelChosen: true } } });
  await h.settle();
  assert.equal(lastIcon(h), '/icons/icon16.png');
  assert.match(lastTitle(h), /（守っています・がっちり）$/);
  await h.write({ settings: { level: 0, levelChosen: true, lastLevel: 5 } });
  assert.equal(lastIcon(h), '/icons/icon-off16.png');
  assert.match(lastTitle(h), /（傘を閉じています）$/);
  await h.write({ settings: { level: 4, levelChosen: true } });
  assert.equal(lastIcon(h), '/icons/icon16.png');
  assert.match(lastTitle(h), /（守っています・ふつう＋）$/);
});

test('ツールバーの傘: 時間を決めて閉じた傘は、その時刻に目を覚まして、ひらいた傘に戻す', async () => {
  const now = Date.parse('2027-03-01T03:00:00Z');
  const until = now + 3600000;
  const h = open({ now, data: { settings: { level: 0, levelChosen: true, lastLevel: 3, offAt: now, offUntil: until } } });
  await h.settle();
  assert.equal(lastIcon(h), '/icons/icon-off16.png');
  assert.match(lastTitle(h), /にひらきます）$/);
  assert.equal(h.alarms.get('turn').when, until);
  await h.advance(3600000);
  await h.alarm('turn');
  assert.equal(lastIcon(h), '/icons/icon16.png');
  assert.match(lastTitle(h), /（守っています・ふつう）$/);
  // 次は、提供の終わりに止まったことを出す
  assert.equal(h.alarms.get('turn').when, Date.parse(h.SF.DEFAULT_CONFIG.endDate));
});

test('ツールバーの傘: 緊急停止中は閉じた傘で「停止中」。件数の札は出さない', async () => {
  const h = open({ data: { settings: { level: 5, levelChosen: true }, remoteConfig: { version: 2, body: { disabled: true } } } });
  await h.settle();
  assert.equal(lastIcon(h), '/icons/icon-off16.png');
  assert.match(lastTitle(h), /（停止中）$/);
  assert.equal(h.alarms.has('turn'), false);
});

test('はじいた投稿の数: X を読み込み直して同じ投稿が届いても、二重に数えない', async () => {
  const h = open();
  const tab = (ids, hide) => h.send({ type: 'metrics', delta: { judged: 10, totalMs: 1, maxMs: 1, stages: { keyword: hide }, actions: { hide }, ids } });
  await tab(['1', '2', '3'], 3);
  assert.equal((await h.send({ type: 'getStatus' })).hits, 3);
  await tab(['1', '2', '3'], 3); // 読み込み直した
  assert.equal((await h.send({ type: 'getStatus' })).hits, 3);
  await tab(['3', '4'], 2);
  assert.equal((await h.send({ type: 'getStatus' })).hits, 4);
  // ID は端末に残さない（ブラウザーを閉じるまでメモリーに持つだけ）。計測の数はこれまでどおり
  assert.ok(!JSON.stringify(h.data).includes('"ids"'));
  assert.deepEqual(plain(h.session.hitIds), ['1', '2', '3', '4']);
  assert.equal(h.data.metrics.actions.hide, 8);
});

test('すべて消すと、はじいた投稿の数と覚えている ID も消える', async () => {
  const h = open();
  await h.send({ type: 'metrics', delta: { judged: 1, actions: { hide: 1 }, ids: ['1'] } });
  await h.send({ type: 'resetAll' });
  assert.equal((await h.send({ type: 'getStatus' })).hits, 0);
  assert.equal(h.session.hitIds, undefined);
});

test('登録してすぐ取り消した語は、サーバーに何も送らない（送ったあとの取り消しは送る）', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'addWordHeld', value: 'ヴァルド' });
  await h.send({ type: 'removeMyWord', value: 'ヴァルド', kind: 'spoiler' });
  await h.advance(20000);
  assert.equal(h.reports().length, 0);
  await h.send({ type: 'addWordHeld', value: 'ヴァルド' });
  await h.advance(9000);
  await h.send({ type: 'removeMyWord', value: 'ヴァルド', kind: 'spoiler' });
  assert.deepEqual(h.reports().map((r) => r.action), ['add', 'retract']);
});

test('もとから物にある名前（@constructor など）の人でも、登録と取り消しができる', async () => {
  const h = open({ server: () => OK });
  assert.equal((await h.send({ type: 'setAuthor', handle: '@constructor', isFF14: null })).ok, true);
  await h.advance(9000);
  assert.equal(h.reports().length, 0, '登録していない人の取り消しは送らない');
  await h.send({ type: 'setAuthor', handle: '@constructor', isFF14: true });
  await h.send({ type: 'setTrusted', handle: '@constructor', on: true });
  assert.deepEqual([plain(h.data.manualAuthors), Object.keys(h.data.trustedAuthors)], [{}, ['constructor']]);
  await h.send({ type: 'relatedPost', handle: 'constructor', id: '1' });
  await h.advance(4000);
  assert.deepEqual(plain(h.data.authorStats), { constructor: ['1'] });
  // 知らない種類のメッセージには答えない
  assert.equal(await h.send({ type: 'constructor' }), undefined);
});

test('終わりの日に、ずっと昔の日付が届いても、確かめるのをやめない（書き直したら元に戻る）', async () => {
  let body = { endDate: '2026-02-23T00:00:00+09:00' };
  let version = 1;
  const h = open({
    data: { shared: { version: 1 } },
    server: (p) => (p === '/v1/version' ? { status: 200, body: { list: 1, config: version } } : p === '/v1/config' ? { status: 200, body: { version, config: body } } : OK),
  });
  await h.send({ type: 'syncNow' });
  assert.equal(h.alarms.get('sync').periodInMinutes, 24 * 60, '終わったあとの、1 日 1 回');
  body = { endDate: '2027-03-23T00:00:00+09:00' };
  version = 2;
  await h.alarm('sync');
  await h.settle();
  assert.equal(h.data.remoteConfig.version, 2);
  assert.equal(h.alarms.get('sync').periodInMinutes, 15);
});

test('早めに終わらせたときも、確かめるのは 30 日のあいだだけ（site/privacy.html の約束）', async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const endDate = '2027-03-01T00:00:00+09:00';
  const h = open({
    now: Date.parse(endDate) + 29 * DAY,
    data: { remoteConfig: { version: 1, body: { endDate } }, shared: { version: 1 } },
    server: (p) => (p === '/v1/version' ? { status: 200, body: { list: 1, config: 1 } } : OK),
  });
  await h.send({ type: 'syncNow' });
  assert.equal(h.calls.length, 1);
  await h.advance(2 * DAY);
  await h.alarm('sync');
  assert.equal(h.calls.length, 1, 'もう、サーバーと通信しない');
  assert.equal(h.alarms.has('sync'), false);
});

test('語の配布が終わったあとは、ブラウザーを開き直しても、1 日 1 回しか確かめない', async () => {
  const asks = (h) => h.calls.filter((c) => c.path === '/v1/version').length;
  const server = (p) => (p === '/v1/version' ? { status: 200, body: { list: 1, config: 0 } } : OK);
  const start = async (h) => {
    for (const f of h.listeners.startup) f();
    await h.settle();
  };
  const h = open({ now: Date.parse('2027-03-25T03:00:00Z'), data: { shared: { version: 1 }, settings: { level: 3, levelChosen: true } }, server });
  await start(h);
  await start(h);
  await start(h);
  assert.equal(asks(h), 1);
  await h.advance(25 * 60 * 60 * 1000);
  await start(h);
  assert.equal(asks(h), 2);
  // 終わる前は、開くたびに確かめる
  const before = open({ data: { shared: { version: 1 } }, server });
  await start(before);
  await start(before);
  assert.equal(asks(before), 2);
});

// もう送ってある語を登録し直して、すぐ取り消すと、一覧からは消えるのに、前の票がサーバーに残っていた
test('もう送ってある語・人を登録し直して、待っているあいだに取り消したら、前の票も取り下げる', async () => {
  const h = open({ server: () => OK });
  const sent = () => h.reports().splice(0).map((r) => [r.kind, r.action]);
  await h.send({ type: 'addWordHeld', value: 'ヴァルド' });
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: true });
  await h.advance(9000);
  assert.deepEqual(sent(), [['spoiler', 'add'], ['author', 'add']]);
  // 登録し直して、2 秒後に取り消す
  await h.send({ type: 'addWordHeld', value: 'ヴァルド' });
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: true });
  await h.advance(2000);
  await h.send({ type: 'removeMyWord', value: 'ヴァルド' });
  await h.send({ type: 'setAuthor', handle: 'someone', isFF14: null });
  await h.advance(20000);
  assert.deepEqual(sent().slice(2), [['spoiler', 'retract'], ['author', 'retract']]);
  assert.deepEqual([words(h, 'myWords').length, words(h, 'pending').length, plain(h.data.manualAuthors)], [0, 0, {}]);
});

test('8 秒のあいだに 2 回登録して取り消した語は、何も送らない', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'addWordHeld', value: 'ヴァルド' });
  await h.advance(3000);
  await h.send({ type: 'addWordHeld', value: 'ヴァルド' });
  await h.advance(3000);
  await h.send({ type: 'removeMyWord', value: 'ヴァルド' });
  await h.advance(20000);
  assert.equal(h.reports().length, 0);
});

// 登録し直したつもりで「取り消す」を押すと、前からの登録まで消えていた
test('もう登録してある語は、登録し直しても何も変えない', async () => {
  const h = open({ server: () => OK });
  await h.send({ type: 'addWordHeld', value: 'ヴァルド' });
  await h.advance(60000);
  const before = h.data.myWords;
  assert.deepEqual(plain(await h.send({ type: 'addWordHeld', value: ' ヴァルド ' })), { ok: true, already: true, word: 'ヴァルド', kind: 'spoiler' });
  await h.advance(60000);
  assert.equal(h.data.myWords, before);
  assert.equal(h.reports().length, 1, 'もう一度は送らない');
  // このパソコンだけに登録してあるありふれた言葉は、あとからでも「みんなにも登録する」を選べる
  await h.send({ type: 'addWordHeld', value: 'ありがとう' });
  const again = await h.send({ type: 'addWordHeld', value: 'ありがとう' });
  assert.deepEqual([again.already, again.common], [true, true]);
  const share = await h.send({ type: 'addWordHeld', value: 'ありがとう', share: true });
  assert.deepEqual([share.ok, share.already, share.asked], [true, undefined, true]);
  await h.advance(9000);
  assert.equal(h.reports().length, 2);
  // 自分で登録して、「この語を外す（自分だけ）」にした語は、登録し直すと、また使う
  await h.send({ type: 'markKnown', words: ['ヴァルド'] });
  assert.equal((await h.send({ type: 'addWordHeld', value: 'ヴァルド' })).already, undefined);
  assert.deepEqual(words(h, 'knownWords'), []);
});

// 外してあった語を、登録して、やっぱり取り消すと、外した印までなくなり、その語でまた隠れるようになっていた
test('外してあった語を登録して取り消したら、外したままに戻す', async () => {
  const h = open({ server: () => OK });
  const marks = () => [words(h, 'ignoredWords'), words(h, 'knownWords').map((w) => w.v)];
  await h.send({ type: 'reportWrong', words: ['ヴァルド'] });
  await h.send({ type: 'markKnown', words: ['ミルシェ', 'ラスボス'] });
  const before = marks();
  assert.deepEqual(before, [['ヴァルド'], ['ミルシェ', 'ラスボス']]);
  for (const value of ['ヴァルド', 'ミルシェ', 'ラスボス']) {
    const r = await h.send({ type: 'addWordHeld', value });
    assert.equal(!!r.local, value === 'ラスボス', 'ありふれた言葉は、このパソコンだけ');
    assert.ok(!marks().flat().includes(value), '登録したら、また使う');
    await h.send({ type: 'addWordHeld', value }); // 続けて 2 回登録しても、はじめの印を覚えておく
    await h.send({ type: 'removeMyWord', value });
  }
  assert.deepEqual([words(h, 'myWords'), ...marks()], [[], ...before]);
  // あとで設定ページの一覧から消したときは、戻さない（みんなのリストにもある語が、知らないうちに隠れなくなる）
  await h.send({ type: 'addWord', value: 'ミルシェ', kind: 'spoiler' });
  await h.advance(70000);
  await h.send({ type: 'removeMyWord', value: 'ミルシェ', kind: 'spoiler' });
  assert.deepEqual(marks(), [['ヴァルド'], ['ラスボス']]);
});

// 省エネで凍結されたタブは、起きるまで返事をしない。1 つずつ待つと、うしろのタブ（いま見ているものも）に新しい版が届かなかった
test('更新のとき、返事をしないタブがあっても、ほかのタブにはすぐ差し込む', async () => {
  const h = open({ server: () => OK });
  const done = [];
  h.chrome.tabs.query = async () => [{ id: 1 }, { id: 2 }, { id: 3, discarded: true }, { id: 4 }];
  h.chrome.tabs.sendMessage = (id) => (id === 1 ? new Promise(() => {}) : id === 4 ? Promise.resolve({ count: 0 }) : Promise.reject(new Error('no receiver')));
  h.chrome.scripting.executeScript = async (o) => void done.push(o.target.tabId);
  for (const f of h.listeners.installed) f({ reason: 'update' });
  await h.settle();
  assert.deepEqual(done, [2], '返事のないタブ・眠っているタブ・もう動いているタブには差し込まない');
});

// 保存が変わると、前と後の中身が、開いている X のタブすべてに配られる。2,000 件をまるごと書き直すと、そのたびに X が止まる
test('クリアしたら読む: 2,000 件まで控え、ふだん書き直すのは新しい分だけ。あふれたら、話題・人だけで隠した投稿の古いものから消す', async () => {
  const before = Array.from({ length: 300 }, (_, i) => ({ id: String(900 - i), h: 'mae', r: i % 2 ? 'word' : 'related', t: 1 })); // 300 件までだった版の控え
  const h = open({ data: { readLater: before }, server: () => OK });
  const list = async () => plain((await h.send({ type: 'listReadLater' })).items);
  assert.deepEqual((await list()).map((x) => x.id), before.map((x) => x.id), '前の版の控えは、そのまま読める');
  const item = (id, r = 'word') => ({ id: String(id), h: 'hito', r });
  // 増えた分は、新しい順に頭へ。前からある投稿は、2 回目に見ても増やさない
  await h.send({ type: 'readLater', items: [item(1001), item(1002), item(900), item(601)] });
  assert.deepEqual((await list()).slice(0, 3).map((x) => x.id), ['1002', '1001', '900']);
  assert.equal((await list()).length, 302);
  assert.ok(plain(h.data.readLater).length <= 200, 'よく書き直す分は 200 件まで');
  let big = 0; // 古い分まで書き直した回数
  h.chrome.storage.onChanged.addListener((ch) => (big += 'readLaterOld' in ch ? 1 : 0));
  for (let i = 0; i < 1600; i += 10) await h.send({ type: 'readLater', items: Array.from({ length: 10 }, (_, k) => item(10000 + i + k)) });
  assert.equal((await list()).length, 1902);
  assert.ok(big <= 17, `古い分を書き直すのは、100 件たまるごと（${big} 回）`);
  // あふれたら、話題だけで隠した古い投稿から消える。ネタバレ語で隠した投稿は残る
  for (let i = 0; i < 300; i += 10) await h.send({ type: 'readLater', items: Array.from({ length: 10 }, (_, k) => item(20000 + i + k)) });
  const now = await list();
  assert.ok(now.length <= 2000 && now.length > 1890, `${now.length} 件`);
  assert.equal(now.filter((x) => x.r === 'related').length, 0);
  assert.ok(now.filter((x) => x.r === 'word').length === now.length && now.filter((x) => x.h === 'mae').length < 150, '話題の分がなくなってから、古いものが消える');
  assert.equal(new Set(now.map((x) => x.id)).size, now.length, '同じ投稿は 1 つ');
  // 1 件だけ消す（古い分からも）・全部消す
  await h.send({ type: 'removeReadLater', id: now[now.length - 1].id });
  assert.equal((await list()).length, now.length - 1);
  assert.equal((await h.send({ type: 'removeReadLater' })).count, 0);
  assert.equal((await list()).length, 0);
});

test('クリアしたら読む: 控えがこわれていても、続きから控える', async () => {
  const h = open({ data: { readLater: 'x', readLaterOld: { a: 1 } }, server: () => OK });
  await h.send({ type: 'readLater', items: [{ id: '5', h: 'hito', r: 'care' }] });
  assert.deepEqual(plain((await h.send({ type: 'listReadLater' })).items).map((x) => x.id), ['5']);
});
