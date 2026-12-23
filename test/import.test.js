const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

// D1 の最小限の代わり（server.test.js と同じ）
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

let imp;
let worker;
test.before(async () => {
  imp = await import('../server/src/importer.js');
  worker = (await import('../server/src/index.js')).default;
});

const FILE_ID = '1NkR7vs4L4XAwQbn-rsNKf1UXbhz4v4fu';
const env = (extra = {}) => ({
  DB: fakeD1(),
  ADD_THRESHOLD: '2',
  REMOVE_THRESHOLD: '5',
  DAILY_LIMIT: '50',
  ADMIN_TOKEN: 'secret',
  IMPORT_FILE_ID: FILE_ID,
  IMPORT_MIN_COUNT: '5',
  IMPORT_MAX_PER_RUN: '30',
  ...extra,
});

const file = (rows, head = '# updated 2026-12-19T12:00:00+09:00') =>
  [head, ...rows.map((r) => r.join('\t'))].join('\n') + '\n';

function fakeFetch(body, { status = 200, type = 'text/plain; charset=utf-8', url } = {}) {
  const calls = [];
  const f = async (u) => {
    calls.push(u);
    return {
      ok: status >= 200 && status < 300,
      status,
      url: url || u,
      headers: new Headers({ 'Content-Type': type }),
      text: async () => body,
    };
  };
  f.calls = calls;
  return f;
}

function decode(b64) {
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}

async function list(e) {
  const res = await worker.fetch(new Request('https://api.example/v1/list'), e, { waitUntil() {} });
  const data = await res.json();
  return { spoiler: decode(data.spoiler), related: decode(data.related) };
}

test('読む: 見出し・件数・種類を確かめ、おかしい行は捨てる', () => {
  const text =
    '\uFEFF' +
    file([
      ['白銀のワンダラー', '120', '確定'],
      ['ウィンタラー', '8', '関連'],
      ['コットル', '4', '確定'], // 件数不足
      ['Fourth', '9', 'その他'], // 種類が不明
      ['ネフェレ', 'たくさん', '確定'], // 件数が数でない
      ['こわれた行'],
      ['https://example.com/x', '50', '確定'],
      ['@someone', '50', '確定'],
      ['12345', '50', '確定'],
      ['ab', '50', '確定'], // 短すぎる
      ['あ'.repeat(31), '50', '確定'], // 長すぎる
      ['ゼファー', '6', '関連'],
      ['ぜふぁー', '7', '確定'], // 表記ゆれ。確定を優先
    ]).replace(/\n/g, '\r\n');
  const r = imp.parseKeywordFile(text, { minCount: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.updated, '2026-12-19T12:00:00+09:00');
  assert.deepEqual(r.entries, [
    { kind: 'spoiler', value: '白銀ノワンダラー', count: 120 },
    { kind: 'related', value: 'ウィンタラー', count: 8 },
    { kind: 'spoiler', value: 'ゼファー', count: 7 },
  ]);
  assert.equal(r.skipped.low_count, 1);
  assert.equal(r.skipped.bad_kind, 1);
  assert.equal(r.skipped.bad_count, 1);
  assert.equal(r.skipped.bad_line, 1);
  assert.equal(r.skipped.bad_word, 5);
  assert.equal(r.skipped.duplicate, 1);
});

test('読む: 見出しがなければ何も使わない（Drive のログイン画面などを読んだとき）', () => {
  assert.equal(imp.parseKeywordFile('<!doctype html><html>').ok, false);
  assert.equal(imp.parseKeywordFile('白銀\t9\t確定').error, 'bad_header');
  assert.equal(imp.parseKeywordFile(null).ok, false);
});

test('設定: ファイル ID・しきい値・上限は vars から。不正な ID なら止める', () => {
  assert.deepEqual(imp.importSettings(env()), { fileId: FILE_ID, minCount: 5, maxPerRun: 30 });
  assert.equal(imp.importSettings(env({ IMPORT_FILE_ID: '' })).fileId, '');
  assert.equal(imp.importSettings(env({ IMPORT_FILE_ID: '../x?y' })).fileId, '');
  assert.equal(imp.importSettings({ IMPORT_FILE_ID: FILE_ID }).minCount, 5);
});

test('取り込み: 新しい語だけ足して即時配布。出どころを残す', async () => {
  const e = env();
  const f = fakeFetch(file([['白銀のワンダラー', '120', '確定'], ['ウィンタラー', '8', '関連']]));
  const r2 = await imp.runImport(e, { fetchImpl: f, rebuild: () => {} });
  assert.equal(f.calls[0], `https://drive.usercontent.google.com/download?id=${FILE_ID}&export=download`);
  assert.equal(r2.status, 'ok');
  assert.equal(r2.added, 2);
  const rows = e.DB.raw.prepare('SELECT kind, value, adds, dev, dev_removed FROM entries ORDER BY value').all();
  assert.deepEqual(rows.map((x) => ({ ...x })), [
    { kind: 'related', value: 'ウィンタラー', adds: 0, dev: 1, dev_removed: 0 },
    { kind: 'spoiler', value: '白銀ノワンダラー', adds: 0, dev: 1, dev_removed: 0 },
  ]);
  const log = e.DB.raw.prepare('SELECT kind, value, count, source, file_updated FROM imports ORDER BY value').all();
  assert.equal(log.length, 2);
  assert.equal(log[0].source, 'drive');
  assert.equal(log[1].count, 120);
  const l = await list(e);
  assert.deepEqual(l.spoiler, ['白銀ノワンダラー']);
  assert.deepEqual(l.related, ['ウィンタラー']);
});

test('取り込み: 配っている語・取り消した語は変えない・消さない。確認待ちの語は開発者の登録に上げる', async () => {
  const e = env();
  const db = e.DB.raw;
  db.prepare(`INSERT INTO entries (kind, value, dev) VALUES ('spoiler', 'バルドル', 1)`).run();
  db.prepare(`INSERT INTO entries (kind, value, adds) VALUES ('spoiler', 'ネフェレ', 1)`).run(); // 確認待ち
  db.prepare(`INSERT INTO entries (kind, value, dev, dev_removed) VALUES ('spoiler', 'ラゲルタ', 0, 1)`).run();
  db.prepare(`INSERT INTO entries (kind, value, dev) VALUES ('related', 'コットル', 1)`).run();
  const before = db.prepare('SELECT * FROM entries ORDER BY kind, value').all();

  // バルドルはファイルにない（消さない）。ネフェレ・ラゲルタ・コットルはファイルにある（変えない）
  const f = fakeFetch(
    file([
      ['ネフェレ', '30', '確定'],
      ['ラゲルタ', '30', '確定'],
      ['コットル', '30', '確定'],
      ['ヴィスナ', '10', '関連'],
    ])
  );
  const r = await imp.runImport(e, { fetchImpl: f, rebuild: () => {} });
  assert.equal(r.status, 'ok');
  assert.equal(r.added, 2);
  assert.equal(r.detail.existing, 2);
  const after = db.prepare(`SELECT * FROM entries WHERE value != 'ヴィスナ' ORDER BY kind, value`).all();
  // 確認待ち（adds = 1）だった 1 件だけが、開発者の登録に変わる
  assert.deepEqual(after, before.map((x) => (x.adds === 1 ? Object.assign(Object.create(null), x, { dev: 1 }) : x)));
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM imports`).get().n, 2);
});

// みんなの登録で配っている語を開発者の登録に上げると、「間違い」の票では外せなくなる
test('取り込み: みんなの登録でもう配っている語は、上げない。あとから「間違い」の票で外せる', async () => {
  const e = env();
  const db = e.DB.raw;
  const add = db.prepare(`INSERT INTO entries (kind, value, adds, wrongs, held) VALUES ('spoiler', ?1, ?2, ?3, ?4)`);
  add.run('モーグリノヒミツ', 2, 0, 0); // 2 人の登録で、配っている
  add.run('シロイトビラ', 9, 5, 0); // 「間違い」は 5 票あるが、登録の半分に届かず、配っている
  add.run('アオイトビラ', 1, 0, 0); // 確認待ち（人数が足りない）
  add.run('クロイトビラ', 3, 0, 1); // 確認待ち（自動では配らない語として止めている）
  const f = fakeFetch(file(['モーグリノヒミツ', 'シロイトビラ', 'アオイトビラ', 'クロイトビラ'].map((w) => [w, '30', '確定'])));
  // 管理者 API と cron が使う道を、そのまま通す
  const real = globalThis.fetch;
  globalThis.fetch = f;
  try {
    const res = await worker.fetch(new Request('https://api.example/v1/admin/import', { method: 'POST', headers: { Authorization: 'Bearer secret' } }), e, { waitUntil() {} });
    const r = await res.json();
    assert.deepEqual([r.status, r.added, r.detail.existing], ['ok', 2, 2]);
  } finally {
    globalThis.fetch = real;
  }
  const dev = db.prepare(`SELECT value FROM entries WHERE dev = 1 ORDER BY value`).all().map((x) => x.value);
  assert.deepEqual(dev, ['アオイトビラ', 'クロイトビラ']);
  // 配っていた語は、5 人の「間違い」で、これまでどおり外れる
  const { isPublished, thresholds } = await import('../server/src/index.js');
  db.prepare(`UPDATE entries SET wrongs = 5 WHERE value = 'モーグリノヒミツ'`).run();
  const row = db.prepare(`SELECT * FROM entries WHERE value = 'モーグリノヒミツ'`).get();
  assert.equal(isPublished(row, thresholds(e)), false);
});

test('取り込み: 同じファイルなら何もしない。force で読み直す', async () => {
  const e = env();
  const body = file([['白銀のワンダラー', '120', '確定']]);
  let rebuilt = 0;
  const { rebuildSnapshot } = await import('../server/src/index.js');
  const rebuild = async (env2) => {
    rebuilt++;
    await rebuildSnapshot(env2, null);
  };
  assert.equal((await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild })).status, 'ok');
  assert.equal(rebuilt, 1);
  const r = await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild });
  assert.equal(r.status, 'unchanged');
  assert.equal(rebuilt, 1);
  const f = await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild, force: true });
  assert.equal(f.status, 'ok');
  assert.equal(f.added, 0); // もう入っている
  assert.equal(rebuilt, 1); // 足していなければ作り直さない
});

test('取り込み: 1 回の上限を超えた分は次の回に足す', async () => {
  const e = env({ IMPORT_MAX_PER_RUN: '2' });
  const body = file([
    ['アケノト', '50', '確定'],
    ['イスルガ', '40', '確定'],
    ['ウツロギ', '30', '関連'],
  ]);
  const r1 = await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild: () => {} });
  assert.equal(r1.added, 2);
  assert.equal(r1.detail.overCap, 1);
  const r2 = await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild: () => {} });
  assert.equal(r2.status, 'ok');
  assert.equal(r2.added, 1);
  const r3 = await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild: () => {} });
  assert.equal(r3.status, 'unchanged');
});

test('取り込み: force で読み直して上限を超えたら、次の回も読み直す', async () => {
  const e = env({ IMPORT_MIN_COUNT: '50' });
  const body = file([
    ['アケノト', '50', '確定'],
    ['イスルガ', '40', '確定'],
    ['ウツロギ', '30', '関連'],
  ]);
  assert.equal((await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild: () => {} })).added, 1);
  // しきい値を下げ、上限 1 で同じファイルを読み直す
  const e2 = { ...e, IMPORT_MIN_COUNT: '5', IMPORT_MAX_PER_RUN: '1' };
  const r1 = await imp.runImport(e2, { fetchImpl: fakeFetch(body), rebuild: () => {}, force: true });
  assert.equal(r1.added, 1);
  assert.equal(r1.detail.overCap, 1);
  const r2 = await imp.runImport(e2, { fetchImpl: fakeFetch(body), rebuild: () => {} });
  assert.equal(r2.status, 'ok');
  assert.equal(r2.added, 1);
  assert.equal((await imp.runImport(e2, { fetchImpl: fakeFetch(body), rebuild: () => {} })).status, 'unchanged');
});

test('取り込み: 足したあと配布リストを作り直せずに終わったら、次の回で作り直す', async () => {
  const e = env();
  const body = file([['白銀のワンダラー', '120', '確定']]);
  const fail = () => {
    throw new Error('rebuild failed');
  };
  await assert.rejects(imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild: fail }));
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM imports').get().n, 1);
  let rebuilt = 0;
  const rebuild = async (env2) => {
    rebuilt++;
    const { rebuildSnapshot } = await import('../server/src/index.js');
    await rebuildSnapshot(env2, null);
  };
  const r = await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild, now: Date.now() + 1000 });
  assert.equal(r.status, 'ok');
  assert.equal(r.added, 0);
  assert.equal(rebuilt, 1);
  assert.deepEqual((await list(e)).spoiler, ['白銀ノワンダラー']);
  // 作り直したあとは、同じファイルでも作り直さない
  await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild, force: true });
  assert.equal(rebuilt, 1);
});

test('取り込み: 共有されていない・取れない・大きすぎるときは何も足さず、結果を残す', async () => {
  const e = env();
  const html = fakeFetch('<!doctype html>', { type: 'text/html; charset=utf-8' });
  assert.equal((await imp.runImport(e, { fetchImpl: html })).status, 'not_public');
  const login = fakeFetch('x', { url: 'https://accounts.google.com/ServiceLogin?continue=x' });
  assert.equal((await imp.runImport(e, { fetchImpl: login })).status, 'not_public');
  assert.equal((await imp.runImport(e, { fetchImpl: fakeFetch('', { status: 404 }) })).status, 'fetch_failed');
  const boom = async () => {
    throw new Error('network');
  };
  assert.equal((await imp.runImport(e, { fetchImpl: boom })).status, 'fetch_failed');
  const big = fakeFetch('# updated x\n' + 'あ'.repeat(300000));
  assert.equal((await imp.runImport(e, { fetchImpl: big })).status, 'too_large');
  assert.equal((await imp.runImport(e, { fetchImpl: fakeFetch('hello') })).status, 'bad_header');
  const st = e.DB.raw.prepare('SELECT last_status, file_hash FROM import_state WHERE id = 1').get();
  assert.equal(st.last_status, 'bad_header');
  assert.equal(st.file_hash, null);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM entries').get().n, 0);
});

test('取り込み: ファイル ID が空なら何もしない', async () => {
  const e = env({ IMPORT_FILE_ID: '' });
  const f = fakeFetch(file([['白銀のワンダラー', '120', '確定']]));
  assert.equal((await imp.runImport(e, { fetchImpl: f })).status, 'disabled');
  assert.equal(f.calls.length, 0);
});

test('cron: ファイル ID が空なら外に取りに行かずに終わる', async () => {
  const e = env({ IMPORT_FILE_ID: '' });
  assert.equal(await worker.scheduled({}, e, { waitUntil() {} }), undefined);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM import_state').get().n, 0);
});

test('管理者 API: トークン必須で今すぐ 1 回取り込める', async () => {
  const e = env({ IMPORT_FILE_ID: '' });
  const call = (headers) =>
    worker.fetch(new Request('https://api.example/v1/admin/import', { method: 'POST', headers }), e, { waitUntil() {} });
  assert.equal((await call({})).status, 401);
  const res = await call({ Authorization: 'Bearer secret' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, status: 'disabled' });
});

test('取り込み: 何百語あっても、データベースへの問い合わせは数回で済む（無料プランは 1 回の実行で 50 回まで）', async () => {
  const e = env();
  let n = 0;
  const wrap = (s) => ({
    raw: s,
    bind: (...a) => wrap(s.bind(...a)),
    first: () => (n++, s.first()),
    all: () => (n++, s.all()),
    run: () => (n++, s.run()),
  });
  const db = e.DB;
  e.DB = { raw: db.raw, prepare: (q) => wrap(db.prepare(q)), batch: (l) => (n++, db.batch(l.map((x) => x.raw))) };
  const rows = Array.from({ length: 400 }, (_, i) => ['架空の人物名' + String.fromCodePoint(0x4e00 + i), '9', '確定']);
  const { rebuildSnapshot } = await import('../server/src/index.js');
  const r = await imp.runImport(e, { fetchImpl: fakeFetch(file(rows)), rebuild: (x) => rebuildSnapshot(x, null) });
  assert.equal(r.added, 30);
  assert.ok(n < 20, `${n} 回`);
});

test('取り込み: だれかが先に 1 回登録しただけの語も配る。ありふれた言葉は配らない', async () => {
  const e = env();
  const post = (value, action) =>
    worker.fetch(
      new Request('https://api.example/v1/report', {
        method: 'POST',
        body: JSON.stringify({ uid: '00000000-0000-4000-8000-000000000001', kind: 'spoiler', value, action }),
      }),
      e,
      { waitUntil() {} }
    );
  await post('ヴァルド', 'add');
  await post('ミルシェ', 'wrong');
  const { rebuildSnapshot } = await import('../server/src/index.js');
  const body = file([['ヴァルド', '40', '確定'], ['ミルシェ', '12', '確定'], ['ました', '900', '確定']]);
  const r = await imp.runImport(e, { fetchImpl: fakeFetch(body), rebuild: (x) => rebuildSnapshot(x, null) });
  assert.equal(r.detail.everyday, 1);
  assert.deepEqual((await list(e)).spoiler, ['ミルシェ', 'ヴァルド']);
});
