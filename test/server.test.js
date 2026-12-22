const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

// D1 の最小限の代わり（node:sqlite）
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const dir = path.join(__dirname, '../server/migrations');
  for (const f of fs.readdirSync(dir).sort()) db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    batch: async (stmts) => {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

let worker;
test.before(async () => {
  worker = (await import('../server/src/index.js')).default;
});

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const env = () => ({ DB: fakeD1(), ADD_THRESHOLD: '2', REMOVE_THRESHOLD: '5', DAILY_LIMIT: '50', ADMIN_TOKEN: 'secret' });

async function call(e, method, p, body, headers = {}) {
  const res = await worker.fetch(
    new Request('https://api.example' + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    }),
    e,
    { waitUntil() {} }
  );
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
}

const report = (e, n, value, action = 'add', kind = 'spoiler') =>
  call(e, 'POST', '/v1/report', { uid: uid(n), kind, value, action });

function decode(b64) {
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}

test('別々の 2 人が登録すると配布リストに入る。同じ人の重複は 1 人', async () => {
  const e = env();
  let r = await report(e, 1, 'ヴァルド');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { ok: true, reporters: 1, published: false });
  r = await report(e, 1, 'ゔぁるど'); // 同じ人・表記ゆれ
  assert.equal(r.data.reporters, 1);
  r = await report(e, 2, 'ヴァルド');
  assert.deepEqual(r.data, { ok: true, reporters: 2, published: true });

  const list = await call(e, 'GET', '/v1/list');
  assert.equal(list.status, 200);
  assert.deepEqual(decode(list.data.spoiler), ['ヴァルド']);
  assert.equal(JSON.stringify(list.data).includes('ヴァルド'), false); // 平文で返さない
  // 本文は保存しない（投稿 ID は「ネタバレが見えた」のときだけ、value に数字として入る）
  const cols = e.DB.raw.prepare('SELECT * FROM reports LIMIT 1').get();
  assert.deepEqual(Object.keys(cols).sort(), ['created_at', 'kind', 'reporter', 'value', 'vote']);
  assert.notEqual(cols.reporter, uid(1)); // 匿名 ID はハッシュにして保存
});

test('「間違い」報告 5 人で配布リストから外れる', async () => {
  const e = env();
  await report(e, 1, 'ヴァルド');
  await report(e, 2, 'ヴァルド');
  for (let i = 10; i < 14; i++) await report(e, i, 'ヴァルド', 'wrong');
  let list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.spoiler), ['ヴァルド']);
  const r = await report(e, 14, 'ヴァルド', 'wrong');
  assert.equal(r.data.published, false);
  list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.spoiler), []);
});

test('自分の登録を取り消すと人数が減る', async () => {
  const e = env();
  await report(e, 1, 'ヴァルド');
  await report(e, 2, 'ヴァルド');
  const r = await report(e, 2, 'ヴァルド', 'retract');
  assert.deepEqual(r.data, { ok: true, reporters: 1, published: false });
});

test('3 文字未満・不正な値・不正な匿名 ID は受け付けない', async () => {
  const e = env();
  assert.equal((await report(e, 1, 'ああ')).data.error, 'bad_value');
  assert.equal((await report(e, 1, 'bad handle!', 'add', 'author')).data.error, 'bad_value');
  const r = await call(e, 'POST', '/v1/report', { uid: 'x', kind: 'spoiler', value: 'ヴァルド', action: 'add' });
  assert.equal(r.data.error, 'bad_uid');
  assert.equal((await report(e, 1, 'ヴァルド', 'delete')).data.error, 'bad_action');
});

test('FF14 勢も同じ仕組みで配布される', async () => {
  const e = env();
  await report(e, 1, '@Hikaru_FF', 'add', 'author');
  await report(e, 2, 'hikaru_ff', 'add', 'author');
  const list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.authors), ['hikaru_ff']);
});

test('1 日の送信上限', async () => {
  const e = env();
  e.DAILY_LIMIT = '3';
  for (let i = 0; i < 3; i++) assert.equal((await report(e, 1, `ことば${i}`)).status, 200);
  const r = await report(e, 1, 'ことば9');
  assert.equal(r.status, 429);
  assert.equal(r.data.error, 'rate_limited');
});

test('しきい値を変えると配布リストを作り直す', async () => {
  const e = env();
  await report(e, 1, 'ヴァルド');
  let list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.spoiler), []);
  e.ADD_THRESHOLD = '1';
  list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.spoiler), ['ヴァルド']);
});

test('ETag が同じなら 304', async () => {
  const e = env();
  const first = await call(e, 'GET', '/v1/list');
  const etag = first.headers.get('ETag');
  assert.ok(etag);
  const second = await call(e, 'GET', '/v1/list', null, { 'If-None-Match': etag });
  assert.equal(second.status, 304);
});

test('開発者の登録は即時反映・2 文字以下も可・トークン必須', async () => {
  const e = env();
  const ng = await call(e, 'POST', '/v1/admin/entries', { entries: [] }, { Authorization: 'Bearer nope' });
  assert.equal(ng.status, 401);
  const ok = await call(
    e,
    'POST',
    '/v1/admin/entries',
    { entries: [{ kind: 'related', value: '暁' }, { kind: 'spoiler', value: 'ヴァルド' }, { kind: 'bad', value: 'x' }] },
    { Authorization: 'Bearer secret' }
  );
  assert.equal(ok.data.applied, 2);
  assert.equal(ok.data.rejected, 1);
  let list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.related), ['暁']);
  assert.deepEqual(decode(list.data.spoiler), ['ヴァルド']);
  // 開発者が取り消すと配布しない
  await call(e, 'POST', '/v1/admin/entries', { entries: [{ kind: 'spoiler', value: 'ヴァルド', remove: true }] }, { Authorization: 'Bearer secret' });
  list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.spoiler), []);
});

test('計測データは 1 人 1 日 1 行で上書き', async () => {
  const e = env();
  await call(e, 'POST', '/v1/metrics', { uid: uid(1), metrics: { judged: 1 } });
  await call(e, 'POST', '/v1/metrics', { uid: uid(1), metrics: { judged: 5 } });
  const rows = e.DB.raw.prepare('SELECT data FROM metrics').all();
  assert.equal(rows.length, 1);
  assert.deepEqual(JSON.parse(rows[0].data), { judged: 5 });
  const s = await call(e, 'GET', '/v1/admin/summary', null, { Authorization: 'Bearer secret' });
  assert.equal(s.data.metrics[0].users, 1);
});

test('CORS と 404', async () => {
  const e = env();
  const o = await worker.fetch(new Request('https://api.example/v1/report', { method: 'OPTIONS' }), e, {});
  assert.equal(o.status, 204);
  assert.equal(o.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await call(e, 'GET', '/nope')).status, 404);
});

test('人数は reports から数え直す（同時送信で水増しされない）', async () => {
  const e = env();
  await report(e, 1, 'ヴァルド');
  // 同じ人の同時送信で差分が二重に足された状態を作る
  e.DB.raw.prepare("UPDATE entries SET adds = 2 WHERE value = 'ヴァルド'").run();
  const r = await report(e, 2, 'ヴァルド', 'wrong');
  assert.equal(r.data.reporters, 1);
  assert.equal(r.data.published, false);
});

test('版番号: 配布リストが変わると list の版が変わる。確認の間隔も返す', async () => {
  const e = env();
  const v1 = (await call(e, 'GET', '/v1/version')).data;
  assert.equal(v1.checkSeconds, 60);
  assert.equal(v1.config, 0);
  await report(e, 1, 'ヴァルド');
  await new Promise((r) => setTimeout(r, 2));
  await report(e, 2, 'ヴァルド');
  const v2 = (await call(e, 'GET', '/v1/version')).data;
  assert.notEqual(v2.list, v1.list);
  // 版番号つきの URL で取ると、その版のリストが返る
  const list = await call(e, 'GET', `/v1/list?v=${v2.list}`);
  assert.equal(list.data.version, v2.list);
  assert.deepEqual(decode(list.data.spoiler), ['ヴァルド']);
});

test('遠隔設定: 検証して部分更新し、版を上げる。null で初期値に戻す', async () => {
  const e = env();
  const auth = { Authorization: 'Bearer secret' };
  assert.equal((await call(e, 'POST', '/v1/admin/config', { config: { checkSeconds: 120 } })).status, 401);
  const bad = await call(e, 'POST', '/v1/admin/config', { config: { checkSeconds: 5, worlds: ['Ti(amat'], selectors: { article: '' } } }, auth);
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.data.fields.sort(), ['checkSeconds', 'selectors.article', 'worlds']);
  const ok = await call(e, 'POST', '/v1/admin/config', { config: { checkSeconds: 120, defaultLevel: 2, unknown: 1, disabled: false } }, auth);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data.config, { checkSeconds: 120, defaultLevel: 2, disabled: false });
  await call(e, 'POST', '/v1/admin/config', { config: { defaultLevel: null } }, auth);
  const v = (await call(e, 'GET', '/v1/version')).data;
  assert.equal(v.checkSeconds, 120);
  const conf = await call(e, 'GET', `/v1/config?v=${v.config}`);
  assert.deepEqual(conf.data.config, { checkSeconds: 120, disabled: false });
});

test('語一覧: 語は返さず、種類・人数・状態だけ。間違いで外れた語は出さない', async () => {
  const e = env();
  await report(e, 1, 'ヴァルド');
  await report(e, 2, 'ヴァルド');
  await report(e, 1, 'ほげほげ'); // 確認待ち
  await report(e, 3, 'エオルゼア', 'add', 'related');
  await report(e, 1, 'とりけし');
  await report(e, 2, 'とりけし');
  for (let i = 10; i < 15; i++) await report(e, i, 'とりけし', 'wrong');
  await report(e, 1, 'ff_xiv_jp', 'add', 'author'); // FF14 勢は出さない
  const r = await call(e, 'GET', '/v1/entries');
  assert.equal(r.status, 200);
  const text = JSON.stringify(r.data);
  for (const w of ['ヴァルド', 'ホゲホゲ', 'エオルゼア', 'ff_xiv_jp']) assert.equal(text.includes(w), false);
  assert.equal(r.data.addThreshold, 2);
  assert.deepEqual(r.data.counts, { spoiler: 1, related: 0, pending: 1 });
  const rows = r.data.entries.map(({ kind, reporters, status }) => [kind, reporters, status]).sort();
  // FF14の話題の語は、運営が入れたものだけ（登録がそろっても配らないので、「確認待ち」にも出さない）
  assert.deepEqual(rows, [
    ['spoiler', 1, 'pending'],
    ['spoiler', 2, 'published'],
  ]);
});

test('しきい値を遠隔設定で変える: 下げるとすぐ配布、上げると届かない語は外れる。種類ごとに変えられる', async () => {
  const e = env();
  const admin = (config) => call(e, 'POST', '/v1/admin/config', { config }, { Authorization: 'Bearer secret' });
  await report(e, 1, 'ひとりめの語');
  await report(e, 1, 'かんれんの語', 'add', 'related');
  let list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.spoiler), []);

  // テスト用に 1 人で配る
  let r = await admin({ addThreshold: 1 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.thresholds.add, { spoiler: 1, related: 1, author: 1, post: 1 });
  list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.spoiler), ['ヒトリメノ語']);
  assert.deepEqual(decode(list.data.related), [], 'FF14の話題の語は、人数がそろっても配らない');
  r = await report(e, 2, 'ふたりめの語');
  assert.equal(r.data.published, true);

  // 本番用に上げる: 届かなくなった語は外れる
  r = await admin({ addThreshold: { spoiler: 2, related: 5 } });
  assert.deepEqual(r.data.thresholds.add, { spoiler: 2, related: 5, author: 2, post: 2 });
  list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.spoiler), []);
  r = await report(e, 3, 'ふたりめの語');
  assert.equal(r.data.published, true);

  const ent = await call(e, 'GET', '/v1/entries');
  assert.deepEqual(ent.data.addThresholds, { spoiler: 2, related: 5, author: 2, post: 2 });

  // 不正な値は受け付けない。null で初期値（2 人）に戻る
  assert.equal((await admin({ addThreshold: 0 })).status, 400);
  assert.equal((await admin({ addThreshold: { foo: 1 } })).status, 400);
  r = await admin({ addThreshold: null });
  assert.deepEqual(r.data.thresholds.add, { spoiler: 2, related: 2, author: 2, post: 2 });
});

test('遠隔設定: 発売日・見直しの節目・新しい目印（仕様 2.21）', async () => {
  const e = env();
  const auth = { Authorization: 'Bearer secret' };
  const bad = await call(e, 'POST', '/v1/admin/config', { config: { releaseDate: 'そのうち', earlyAccessDate: 'いつか', reviewDays: [0] } }, auth);
  assert.equal(bad.status, 400);
  const ok = await call(
    e,
    'POST',
    '/v1/admin/config',
    { config: { earlyAccessDate: '2027-02-19T00:00:00+09:00', releaseDate: '2027-02-23T00:00:00+09:00', reviewDays: [7, 14], selectors: { homeTabs: '[role="tab"]', compose: '[contenteditable]', recommend: 'aside' } } },
    auth
  );
  assert.equal(ok.status, 200);
  const c = ok.data.config;
  assert.equal(c.releaseDate, '2027-02-23T00:00:00+09:00');
  assert.equal(c.earlyAccessDate, '2027-02-19T00:00:00+09:00');
  assert.deepEqual(c.reviewDays, [7, 14]);
  assert.equal(c.selectors.homeTabs, '[role="tab"]');
});

// 「ネタバレが見えた」を押した投稿（2026-12-20 追加）。語と同じく、別々の人がそろったら全員に配る
test('「ネタバレが見えた」の投稿: 2 人そろったら配る。ID は数字だけ。人数は遠隔設定で変えられる', async () => {
  const e = env();
  const admin = (config) => call(e, 'POST', '/v1/admin/config', { config }, { Authorization: 'Bearer secret' });
  let r = await report(e, 1, '1870000000000000001', 'add', 'post');
  assert.deepEqual(r.data, { ok: true, reporters: 1, published: false });
  let list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.posts), [], '1 人では配らない（いたずら対策）');
  r = await report(e, 1, '1870000000000000001', 'add', 'post'); // 同じ人の 2 回目は 1 人のまま
  assert.equal(r.data.reporters, 1);
  r = await report(e, 2, '1870000000000000001', 'add', 'post');
  assert.deepEqual(r.data, { ok: true, reporters: 2, published: true });
  list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.posts), ['1870000000000000001']);
  assert.equal(list.data.counts.posts, 1);
  // 数字以外（URL・本文・アカウント）は受け付けない
  for (const bad of ['https://x.com/a/status/1', 'abc', '12 34', '1'.repeat(26), '']) {
    assert.equal((await report(e, 3, bad, 'add', 'post')).status, 400, bad);
  }
  // 「間違い」5 人で外れる・取り消しで人数が減る（語と同じ）
  r = await report(e, 1, '1870000000000000001', 'retract', 'post');
  assert.deepEqual(r.data, { ok: true, reporters: 1, published: false });
  // そろう人数は遠隔設定で変えられる（最初は 2。投稿だけ変えることもできる）
  r = await admin({ addThreshold: { post: 1 } });
  assert.deepEqual(r.data.thresholds.add, { spoiler: 2, related: 2, author: 2, post: 1 });
  list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.posts), ['1870000000000000001']);
  r = await admin({ addThreshold: { post: 3 } });
  list = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(list.data.posts), []);
  // 投稿は語の一覧（登録サイト）には出さない
  const ent = await call(e, 'GET', '/v1/entries');
  assert.equal(ent.data.entries.some((x) => x.kind === 'post'), false);
});

// 「隠す必要なかった」で投稿を外すのは、「見えた」の票と比べて大きく上回ったときだけ（2026-12-20）
// 少人数で本物のネタバレを全員の画面に戻せないようにする。倍率と最低人数は遠隔設定で変えられる
test('「ネタバレが見えた」の投稿: 「隠す必要なかった」が最低人数以上かつ「見えた」の倍率以上で外れる', async () => {
  const e = env();
  const admin = (config) => call(e, 'POST', '/v1/admin/config', { config }, { Authorization: 'Bearer secret' });
  const posts = async () => decode((await call(e, 'GET', '/v1/list')).data.posts);
  const id = '1870000000000000002';
  // 「見えた」4 人
  for (let u = 1; u <= 4; u++) await report(e, u, id, 'add', 'post');
  assert.deepEqual(await posts(), [id]);
  // 初期値は 2 倍・最低 5 人。「隠す必要なかった」7 人（4 の 2 倍に届かない）では外れない
  for (let u = 11; u <= 17; u++) await report(e, u, id, 'wrong', 'post');
  assert.deepEqual(await posts(), [id], '7 人 < 4×2 なので外さない');
  let r = await report(e, 18, id, 'wrong', 'post');
  assert.deepEqual(r.data, { ok: true, reporters: 4, published: false }, '8 人 = 4×2 で外れる');
  assert.deepEqual(await posts(), []);
  // 「見えた」が増えると戻る
  r = await report(e, 5, id, 'add', 'post');
  assert.equal(r.data.published, true);
  // 倍率と最低人数は遠隔設定で変えられる（小数も可）
  r = await admin({ postRemoveRatio: 1.5, postRemoveMin: 3 });
  assert.deepEqual(r.data.thresholds.postRemove, { ratio: 1.5, min: 3 });
  assert.deepEqual(await posts(), [], '8 人 ≥ 5×1.5 なので外れる');
  r = await admin({ postRemoveRatio: 3 });
  assert.deepEqual(r.data.thresholds.postRemove, { ratio: 3, min: 3 }, '指定しなかった値は前のまま');
  assert.deepEqual(await posts(), [id]);
  // 「見えた」が少ない投稿でも、最低人数に届くまでは外れない
  const id2 = '1870000000000000003';
  await admin({ postRemoveRatio: 2, postRemoveMin: 5 });
  for (let u = 1; u <= 2; u++) await report(e, u, id2, 'add', 'post');
  for (let u = 21; u <= 24; u++) await report(e, u, id2, 'wrong', 'post');
  assert.ok((await posts()).includes(id2), '4 人 < 最低 5 人なので外さない');
  await report(e, 25, id2, 'wrong', 'post');
  assert.ok(!(await posts()).includes(id2));
  // おかしな値は受け付けない
  for (const bad of [{ postRemoveRatio: 0 }, { postRemoveRatio: '2' }, { postRemoveMin: 0 }, { postRemoveMin: 1.5 }]) {
    assert.equal((await admin(bad)).status, 400, JSON.stringify(bad));
  }
});

// 語は従来どおり「間違い」の人数だけで外す（投稿だけを変えた）
test('語の外し方は変えていない（「間違い」5 人で外れる）', async () => {
  const e = env();
  for (let u = 1; u <= 10; u++) await report(e, u, 'ヴァルド', 'add', 'spoiler');
  for (let u = 11; u <= 14; u++) await report(e, u, 'ヴァルド', 'wrong', 'spoiler');
  let list = await call(e, 'GET', '/v1/list');
  assert.ok(decode(list.data.spoiler).includes('ヴァルド'));
  await report(e, 15, 'ヴァルド', 'wrong', 'spoiler');
  list = await call(e, 'GET', '/v1/list');
  assert.ok(!decode(list.data.spoiler).includes('ヴァルド'));
});

// Workers は、入口のファイルが数や文字列を export していると起動しない（2026-12-20 に手元の wrangler dev で見つけた）
test('語の外し方: 5 人以上、かつ登録した人の半分以上の「間違い」で外れる（多くの人が登録した語は、少人数では消せない）', async () => {
  const e = env();
  const has = async (v) => decode((await call(e, 'GET', '/v1/list')).data.spoiler).includes(v);
  for (let i = 0; i < 20; i++) await report(e, i, 'ヴァルド');
  for (let i = 100; i < 109; i++) await report(e, i, 'ヴァルド', 'wrong');
  assert.equal(await has('ヴァルド'), true, '20 人が登録した語は、9 人では外れない');
  await report(e, 109, 'ヴァルド', 'wrong');
  assert.equal(await has('ヴァルド'), false, '10 人（半分）で外れる');
  // 外れたあとの「間違い」も数える（1 人の登録で戻ってしまわないように）
  await report(e, 110, 'ヴァルド', 'wrong');
  assert.equal(e.DB.raw.prepare('SELECT wrongs FROM entries WHERE value = ?').get('ヴァルド').wrongs, 11);
  await report(e, 20, 'ヴァルド');
  await report(e, 21, 'ヴァルド');
  assert.equal(await has('ヴァルド'), false);
});

test('まだそろっていない語への「間違い」は数えない。自分の登録への「間違い」は、取り消しになる', async () => {
  const e = env();
  const row = (v) => e.DB.raw.prepare('SELECT adds, wrongs FROM entries WHERE value = ?').get(v);
  for (let i = 100; i < 105; i++) assert.deepEqual((await report(e, i, 'ミルシェ', 'wrong')).data, { ok: true, reporters: 0, published: false });
  await report(e, 1, 'ミルシェ');
  await report(e, 101, 'ミルシェ', 'wrong');
  assert.equal((await report(e, 2, 'ミルシェ')).data.published, true, '先回りした票では封じられない');
  await report(e, 1, 'ナカムラ');
  await report(e, 1, 'ナカムラ', 'wrong');
  assert.deepEqual({ ...row('ナカムラ') }, { adds: 0, wrongs: 0 });
  assert.equal((await report(e, 2, 'ナカムラ')).data.published, false, '本人が間違いとした語は、次の 1 人では配られない');
});

test('外し方の決まりを変えたら、配布リストを作り直す', async () => {
  const e = env();
  await report(e, 1, 'ヴァルド');
  await report(e, 2, 'ヴァルド');
  const before = (await call(e, 'GET', '/v1/list')).data.version;
  const old = JSON.parse(e.DB.raw.prepare('SELECT thresholds FROM snapshot').get().thresholds);
  delete old.rule;
  e.DB.raw.prepare('UPDATE snapshot SET thresholds = ?, version = 5').run(JSON.stringify(old));
  assert.notEqual((await call(e, 'GET', '/v1/list')).data.version, 5);
  assert.ok(before > 5);
});

test('運営が消した語は、配布リストの dropped で知らせる', async () => {
  const e = env();
  await report(e, 1, 'オシラセ');
  await report(e, 2, 'オシラセ');
  assert.deepEqual(decode((await call(e, 'GET', '/v1/list')).data.dropped), []);
  await call(e, 'POST', '/v1/admin/entries', { entries: [{ kind: 'spoiler', value: 'オシラセ', remove: true }] }, { Authorization: 'Bearer secret' });
  const { data } = await call(e, 'GET', '/v1/list');
  assert.deepEqual(decode(data.spoiler), []);
  assert.deepEqual(decode(data.dropped), ['オシラセ']);
});

// 1 つの報告のあいだの、データベースへの問い合わせを 1 つずつ失敗させる（実行する前に・実行したのに答えが届かない）。
// 拡張機能は、同じ報告を送り直す。票はもう入っていることもあるので、それだけでは作り直しのきっかけにならない
test('登録の途中のどこで失敗しても、送り直しと、次に版番号を聞かれたときに、配布リストが合う', async () => {
  const vote = (from, to, action) => async (e) => {
    for (let i = from; i <= to; i++) await report(e, i, 'ヴァルド', action);
  };
  const quiet = console.error;
  console.error = () => {}; // 失敗の記録は、ここでは出さない
  let failed = 0;
  try {
    for (const [what, before, act, want] of [
      ['配り始める', vote(1, 1), vote(2, 2), true],
      ['「間違い」で外れる', async (e) => (await vote(1, 2)(e), await vote(3, 6, 'wrong')(e)), vote(7, 7, 'wrong'), false],
      ['取り消しで外れる', vote(1, 2), vote(2, 2, 'retract'), false],
    ]) {
      for (const executed of [false, true]) {
        for (let at = 0, over = false; !over; at++) {
          const e = env();
          await report(e, 1, 'ミルシェ');
          await report(e, 2, 'ミルシェ'); // もう配っている一覧がある
          await before(e);
          const { prepare, batch } = e.DB;
          let n = 0;
          const step = async (run) => {
            if (n++ !== at) return run();
            if (executed) await run();
            throw new Error('D1_ERROR');
          };
          const watch = (s) => ({ raw: s, bind: (...a) => watch(s.bind(...a)), first: () => step(s.first), all: () => step(s.all), run: () => step(s.run) });
          e.DB.prepare = (sql) => watch(prepare(sql));
          e.DB.batch = (stmts) => step(() => batch(stmts.map((s) => s.raw)));
          await act(e);
          over = n <= at; // 失敗させるところが、もうない
          Object.assign(e.DB, { prepare, batch });
          await act(e); // 送り直し
          await call(e, 'GET', '/v1/version');
          const list = decode((await call(e, 'GET', '/v1/list')).data.spoiler);
          assert.equal(list.includes('ヴァルド'), want, `${what}: ${at + 1} 番目の問い合わせ（実行${executed ? '済み' : '前'}）`);
          if (!over) failed++;
        }
      }
    }
  } finally {
    console.error = quiet;
  }
  assert.ok(failed > 50, `失敗を ${failed} 通りまねた`);
});

test('ありふれた言葉は、登録がそろっても配らない。運営が入れたら配る。拡張機能と同じ見分け方', async () => {
  const e = env();
  const { isEveryday } = await import('../server/src/everyday.js');
  const SF = require('./load-shared.js');
  require('../extension/src/data/everyday.js');
  require('../extension/src/shared/common-words.js');
  // 記号や伸ばし棒を足しただけの形・語の一部・同じ字のくり返し・X の画面の決まり文句も、ありふれた言葉とみる
  const common = [
    'ました', 'ている', 'ナイト', '123', 'rt', 'ラスボス', '裏切り者',
    '#ラスボス', 'ラスボス！', '「裏切り者」', 'ラスボスー', 'ああああ', 'wwww', '！？！？', '🎉🎉🎉', 'いいね', 'フォロー中',
    ...SF.EVERYDAY_WORDS.split(/\s+/).filter(Boolean),
    ...SF.EVERYDAY_UI.split('\n').map((x) => x.trim()).filter(Boolean),
  ].map((w) => SF.normalize(w));
  common.push(SF.normalize('ラメン')); // 「ー」のない書き方も、「ラーメン」の投稿を隠す
  // 名前の「ー」は取らずに比べる（「ゼーン」は「プレゼント」を隠さないのに、取ると「ゼン」になって、ありふれた言葉に見える）
  const names = ['ヴァルド', '白銀の塔', 'ミルシェ', '#ヴァルド', 'ノヴァリス大陸', 'ゼーン', 'ミーナ', 'シーカ', 'ベーラ', 'サーラ'];
  for (const w of [...common, ...names].map((x) => SF.normalize(x))) {
    assert.equal(isEveryday(w), common.includes(w), w);
    assert.equal(SF.isEveryday(w), common.includes(w), w);
  }
  await report(e, 1, 'ました');
  assert.equal((await report(e, 2, 'ました')).data.published, false);
  await report(e, 1, 'ヴァルド');
  assert.equal((await report(e, 2, 'ヴァルド')).data.published, true);
  assert.deepEqual(decode((await call(e, 'GET', '/v1/list')).data.spoiler), ['ヴァルド']);
  await call(e, 'POST', '/v1/admin/entries', { entries: [{ kind: 'spoiler', value: 'ました' }] }, { Authorization: 'Bearer secret' });
  assert.equal(decode((await call(e, 'GET', '/v1/list')).data.spoiler).length, 2);
});

test('FF14 の話題の語は、ネタバレ語としての登録がそろっても配らない。運営が入れたら配る', async () => {
  const e = env();
  const admin = (entries) => call(e, 'POST', '/v1/admin/entries', { entries }, { Authorization: 'Bearer secret' });
  await admin([{ kind: 'related', value: 'ノヴァリス大陸' }]);
  for (let i = 1; i <= 4; i++) assert.equal((await report(e, i, 'ノヴァリス大陸')).data.published, false);
  assert.deepEqual(decode((await call(e, 'GET', '/v1/list')).data.spoiler), []);
  await admin([{ kind: 'spoiler', value: 'ノヴァリス大陸' }]);
  assert.equal(decode((await call(e, 'GET', '/v1/list')).data.spoiler).length, 1);
});

// held は、語が初めて登録されたときにしか付かなかった。前からある行・あとから話題の語になった語が、次の 1 人で全員に配られていた
test('ありふれた言葉と話題の語は、前から登録されていた分も、あとから話題の語になった分も配らない', async () => {
  const e = env();
  const admin = (entries) => call(e, 'POST', '/v1/admin/entries', { entries }, { Authorization: 'Bearer secret' });
  const list = async () => decode((await call(e, 'GET', '/v1/list')).data.spoiler);
  // held を足す前のサーバーで 1 人が登録した形
  await report(e, 1, 'ラスボス');
  e.DB.raw.exec("UPDATE entries SET held = 0 WHERE kind = 'spoiler'");
  assert.equal((await report(e, 2, 'ラスボス')).data.published, false);
  // 1 人が登録したあとで、運営が話題の語にした
  await report(e, 1, 'ノヴァリス大陸');
  assert.equal((await admin([{ kind: 'related', value: 'ノヴァリス大陸' }])).data.applied, 1);
  assert.equal((await report(e, 2, 'ノヴァリス大陸')).data.published, false);
  // 人数がそろって配られていた語でも、話題の語にしたら、ネタバレ語としては配らない
  for (const n of [1, 2]) await report(e, n, 'ミルシェ');
  assert.deepEqual(await list(), ['ミルシェ']);
  await admin([{ kind: 'related', value: 'ミルシェ' }]);
  assert.deepEqual(await list(), []);
  // サイトの一覧にも出さない（「あと 1 人」と言えないので）
  const { data } = await call(e, 'GET', '/v1/entries');
  assert.deepEqual(data.counts, { spoiler: 0, related: 2, pending: 0 });
  assert.deepEqual(data.entries.map((x) => [x.kind, x.status]), [['related', 'published'], ['related', 'published']]);
});

test('FF14 の話題の語として登録しても、同じ語がネタバレ語として配られるのを止められない', async () => {
  const e = env();
  for (let i = 1; i <= 3; i++) assert.equal((await report(e, i, 'ヴァルド', 'add', 'related')).data.published, false);
  await report(e, 4, 'ヴァルド');
  assert.equal((await report(e, 5, 'ヴァルド')).data.published, true);
  const { data } = await call(e, 'GET', '/v1/list');
  assert.deepEqual([decode(data.spoiler), decode(data.related)], [['ヴァルド'], []]);
  // 運営が入れた話題の語は、これまでどおり配る。記号が付いていても、同じ語とみる
  await call(e, 'POST', '/v1/admin/entries', { entries: [{ kind: 'related', value: 'ノヴァリス' }] }, { Authorization: 'Bearer secret' });
  for (let i = 1; i <= 3; i++) assert.equal((await report(e, i, '#ノヴァリス！')).data.published, false);
  assert.deepEqual(decode((await call(e, 'GET', '/v1/list')).data.related), ['ノヴァリス']);
});

test('登録・報告・計測は、Web ページからは受け付けない（開いた人のブラウザーから、本人の知らないうちに票を入れさせない）', async () => {
  const e = env();
  const body = { uid: uid(1), kind: 'spoiler', value: 'ヴァルド', action: 'add' };
  for (const Origin of ['https://evil.example', 'null', 'http://localhost:8788', 'https://ffxiv-spoiler.pages.dev']) {
    assert.equal((await call(e, 'POST', '/v1/report', body, { Origin })).status, 403, Origin);
    assert.equal((await call(e, 'POST', '/v1/metrics', { uid: uid(1), metrics: {} }, { Origin })).status, 403, Origin);
  }
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM entries').get().n, 0);
  assert.equal((await call(e, 'POST', '/v1/report', body, { Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' })).data.reporters, 1);
  // 読むだけ・開発者用（トークンが要る）は、これまでどおり
  assert.equal((await call(e, 'GET', '/v1/entries', undefined, { Origin: 'https://ffxiv-spoiler.pages.dev' })).status, 200);
  assert.equal((await call(e, 'POST', '/v1/admin/config', { config: { checkSeconds: 90 } }, { Origin: 'https://admin.example', Authorization: 'Bearer secret' })).status, 200);
});

test('同じ場所からの送りすぎは、少しあとで送り直す答え（503）で止める。データベースには触らない', async () => {
  const keys = [];
  const e = Object.assign(env(), { PER_ADDRESS: { limit: async ({ key }) => ({ success: keys.push(key) <= 2 }) } });
  const send = (n) => call(e, 'POST', '/v1/report', { uid: uid(n), kind: 'spoiler', value: 'ヴァルド', action: 'add' }, { 'CF-Connecting-IP': '203.0.113.7' });
  assert.equal((await send(1)).status, 200);
  assert.equal((await send(2)).status, 200);
  const before = e.DB.prepare;
  e.DB.prepare = () => assert.fail('止めるときは、データベースを読まない');
  const r = await send(3);
  assert.deepEqual([r.status, r.data.error], [503, 'busy']);
  assert.equal((await call(e, 'POST', '/v1/metrics', { uid: uid(4), metrics: {} })).status, 503);
  e.DB.prepare = before;
  assert.deepEqual(keys, ['203.0.113.7', '203.0.113.7', '203.0.113.7', 'none']);
  // IPv6 は、同じ回線（前の 4 組）なら同じ場所とみる
  const { network } = await import('../server/src/index.js');
  for (const ip of ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::9', '2001:db8:1:2:ffff::']) assert.equal(network(ip), '2001:db8:1:2', ip);
  assert.equal(network('2001:db8::1'), '2001:db8:0:0');
  assert.equal(network('::1'), '0:0:0:0');
});

test('サーバーを出すときは、先にデータベースの列を足す（足す前に新しいコードを出すと、語の一覧を配れなくなる）', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(__dirname, '../server/package.json'), 'utf8'));
  assert.match(scripts.deploy, /migrate:remote.*&&.*wrangler deploy/);
});

test('遠隔設定: 終わりの日に昔の日付、閉じていない目印は受け付けない', async () => {
  const e = env();
  const admin = (config) => call(e, 'POST', '/v1/admin/config', { config }, { Authorization: 'Bearer secret' });
  const day = (n) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();
  assert.deepEqual((await admin({ endDate: day(-30) })).data.fields, ['endDate']);
  assert.equal((await admin({ endDate: day(-0.5) })).status, 200, 'いま終えることはできる');
  assert.equal((await admin({ endDate: day(60) })).status, 200);
  for (const s of ['article[data-testid="tweet', 'article /*', 'article) , (b', 'article { }', 'a[b', "a:is(b", 'a\\']) {
    assert.deepEqual((await admin({ selectors: { article: s } })).data.fields, ['selectors.article'], s);
  }
  assert.equal((await admin({ selectors: { article: 'article[data-testid="(x"]:not(:is(a, b) c)', me: 'nav a[href]' } })).status, 200);
});

test('知らない種類・もとから物にある名前の操作は受け付けない', async () => {
  const e = env();
  for (const action of ['constructor', 'toString', '__proto__', '', null, 1]) assert.equal((await report(e, 1, 'ヴァルド', action)).status, 400, String(action));
  for (const kind of ['constructor', 'words', null]) assert.equal((await report(e, 1, 'ヴァルド', 'add', kind)).status, 400, String(kind));
});

test('入口のファイルは数・文字列を export しない（Workers が起動しなくなる）', async () => {
  const mod = await import('../server/src/index.js');
  for (const [k, v] of Object.entries(mod)) {
    assert.ok(!['number', 'string', 'boolean'].includes(typeof v), `export ${k} は ${typeof v}`);
  }
});
