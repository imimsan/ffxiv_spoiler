// 共有サーバー（Cloudflare Workers + D1）。仕様 2.9 / 2.10 / 2.13 / 5.2。
//
// GET  /v1/version         版番号だけ（配布リスト・設定・確認の間隔）。30 秒キャッシュ（仕様 2.15）
// GET  /v1/list?v=版        配布リスト（難読化済み）。版番号つきの URL ごとにキャッシュ
// GET  /v1/config?v=版      遠隔設定（データだけ）
// POST /v1/report          語・FF14 勢・「ネタバレが見えた」投稿の登録 / 「間違い」報告 / 自分の登録の取り消し
// POST /v1/metrics         匿名の計測データ（ユーザーが選んだ場合だけ）
// POST /v1/admin/entries   開発者による登録・取り消し（即時反映。要 ADMIN_TOKEN）
// POST /v1/admin/config    遠隔設定の変更（要 ADMIN_TOKEN）
// GET  /v1/admin/summary   集計の確認（要 ADMIN_TOKEN）
// POST /v1/admin/import    外部の語リストの取り込みを今すぐ 1 回実行（要 ADMIN_TOKEN。?force=1 で同じファイルも読み直す）
//
// cron（wrangler.toml の [triggers]）で 15 分ごとに外部の語リストを取り込む（importer.js）

import { normalize, MIN_USER_WORD_LENGTH, MAX_WORD_LENGTH } from './normalize.js';
import { bareWord, isEveryday } from './everyday.js';
import { validateConfig } from './config.js';
import { runImport } from './importer.js';

// post: 「ネタバレが見えた」を押した投稿の ID（数字だけ。本文・URL・投稿者は受け取らない。2026-12-20 追加）
export const KINDS = ['spoiler', 'related', 'author', 'post'];
const POST_ID_RE = /^[0-9]{1,25}$/;
// 配る「見えた」投稿の上限（新しい順）。配布リストが大きくなりすぎないように
const MAX_SHARED_POSTS = 5000;
const ACTIONS = { add: 1, wrong: -1, retract: 0 };
const UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HANDLE_RE = /^[a-z0-9_]{1,15}$/;
const LIST_CACHE_SECONDS = 300;
const VERSION_CACHE_SECONDS = 30;
const DEFAULT_CHECK_SECONDS = 60;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, If-None-Match',
  'Access-Control-Max-Age': '86400',
};

// しきい値（仕様 2.10 / 2.18）。遠隔設定 > wrangler.toml の [vars] > 初期値（登録 2 人・削除 5 人）の順に使う。
// 登録のしきい値は種類ごと（確定語・関連語・FF14 勢）に持つ
export function thresholds(env, conf = {}) {
  const int = (v, d) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  const num = (v, d) => {
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  const base = int(env.ADD_THRESHOLD, 2);
  const add = { spoiler: base, related: base, author: base, post: base };
  const a = conf && conf.addThreshold;
  if (Number.isInteger(a)) for (const k of Object.keys(add)) add[k] = a;
  else if (a && typeof a === 'object') for (const k of Object.keys(add)) if (Number.isInteger(a[k])) add[k] = a[k];
  return {
    add,
    remove: Number.isInteger(conf && conf.removeThreshold) ? conf.removeThreshold : int(env.REMOVE_THRESHOLD, 5),
    // 「ネタバレが見えた」投稿を配布から外す条件。「隠す必要なかった」が min 人以上、
    // かつ「見えた」の ratio 倍以上になったときだけ外す（見えた人が多い投稿ほど外れにくい）
    postRemove: {
      ratio: num(conf && conf.postRemoveRatio, num(env.POST_REMOVE_RATIO, 2)),
      min: Number.isInteger(conf && conf.postRemoveMin) ? conf.postRemoveMin : int(env.POST_REMOVE_MIN, 5),
    },
    dailyLimit: int(env.DAILY_LIMIT, 50),
    // 外し方の決まりの版。決まりを変えたら上げる（配布リストを作り直すきっかけになる。currentSnapshot）
    rule: 3,
  };
}

// 投稿が「隠す必要なかった」で外れたか
export function postRemoved(row, t) {
  return row.wrongs >= t.postRemove.min && row.wrongs >= t.postRemove.ratio * row.adds;
}

async function loadThresholds(env) {
  const conf = await currentConfig(env);
  let body = {};
  try {
    body = JSON.parse(conf.body || '{}');
  } catch {
    body = {};
  }
  return thresholds(env, body);
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...headers },
  });
}

function obfuscate(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let bin = '';
  // 1 文字ずつつなぐと 3 倍かかる（無料プランで 1 回に使える計算時間は 10 ミリ秒）
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 匿名 ID はそのまま保存せずハッシュにする
async function reporterKey(uid, env) {
  return (await sha256Hex((env.REPORTER_SALT || '') + ':' + uid.toLowerCase())).slice(0, 32);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/** 語・アカウント ID を検証して正規化する。不正なら null */
export function normalizeValue(kind, raw, { dev = false } = {}) {
  if (typeof raw !== 'string') return null;
  if (kind === 'author') {
    const h = raw.trim().replace(/^@/, '').toLowerCase();
    return HANDLE_RE.test(h) ? h : null;
  }
  if (kind === 'post') {
    const id = raw.trim();
    return POST_ID_RE.test(id) ? id : null;
  }
  const v = normalize(raw);
  const len = [...v].length;
  if (len === 0 || len > MAX_WORD_LENGTH) return null;
  if (!dev && len < MIN_USER_WORD_LENGTH) return null;
  return v;
}

// 語・アカウントが「間違い」で外れたか。人数の下限に加えて、登録した人の半分以上が必要（多くの人が登録した語を、少人数では消せない）
export function wordRemoved(row, t) {
  return row.wrongs >= t.remove && row.wrongs * 2 >= row.adds;
}

export function isPublished(row, t, kind) {
  if (!row) return false;
  if (row.dev_removed) return false;
  if (row.dev) return true;
  // ありふれた言葉と話題の語は、登録がそろっても配らない（全員の画面が隠れるため）。運営が確かめて入れたら配る
  if (row.held) return false;
  const k = kind || row.kind;
  // FF14の話題の語は、運営が用意したものだけを配る（2026-12-19 の決定。2 人で、本物のネタバレ語を「話題の語」にして封じられないように）
  if (k === 'related') return false;
  const need = t.add[k] ?? t.add.spoiler;
  if (k === 'post') return row.adds >= need && !postRemoved(row, t);
  return row.adds >= need && !wordRemoved(row, t);
}

// 登録がしきい値に届いているか（配られているか、「間違い」で外れたか）。運営が入れた語も届いているとみなす
function reached(row, t, kind) {
  return !!row && (!!row.dev || row.adds >= (t.add[kind] ?? t.add.spoiler));
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function authorized(request, env) {
  const token = env.ADMIN_TOKEN;
  if (!token) return false;
  return request.headers.get('Authorization') === `Bearer ${token}`;
}

// ---- 配布リスト ----

export async function rebuildSnapshot(env, origin) {
  const t = await loadThresholds(env);
  const { results } = await env.DB.prepare(
    `SELECT kind, value FROM entries
      WHERE kind IN ('spoiler', 'related', 'author') AND dev_removed = 0 AND (dev = 1 OR (held = 0 AND NOT (wrongs >= ?1 AND wrongs * 2 >= adds) AND (
        (kind = 'spoiler' AND adds >= ?2) OR (kind = 'author' AND adds >= ?3))))
      ORDER BY kind, value`
  )
    .bind(t.remove, t.add.spoiler, t.add.author)
    .all();
  const lists = { spoiler: [], related: [], author: [], post: [] };
  for (const r of results) lists[r.kind]?.push(r.value);
  // 「ネタバレが見えた」投稿（ID だけ）。新しく入ったものから上限まで
  const posts = await env.DB.prepare(
    `SELECT value FROM entries
      WHERE kind = 'post' AND dev_removed = 0 AND (dev = 1 OR (adds >= ?1 AND NOT (wrongs >= ?2 AND wrongs >= ?3 * adds)))
      ORDER BY rowid DESC LIMIT ?4`
  )
    .bind(t.add.post, t.postRemove.min, t.postRemove.ratio, MAX_SHARED_POSTS)
    .all();
  for (const r of posts.results) lists.post.push(r.value);
  // 運営が消したネタバレ語。拡張機能は、票で外れた語をしばらく隠し続けるが、ここにある語はすぐに外す
  const dropped = await env.DB.prepare(
    `SELECT value FROM entries WHERE kind = 'spoiler' AND dev_removed = 1 ORDER BY rowid DESC LIMIT 500`
  ).all();
  const version = Date.now();
  const body = JSON.stringify({
    version,
    spoiler: obfuscate(lists.spoiler),
    related: obfuscate(lists.related),
    authors: obfuscate(lists.author),
    posts: obfuscate(lists.post),
    dropped: obfuscate(dropped.results.map((r) => r.value)),
    counts: { spoiler: lists.spoiler.length, related: lists.related.length, authors: lists.author.length, posts: lists.post.length },
    config: { dailyLimit: t.dailyLimit },
  });
  await env.DB.prepare(
    `INSERT INTO snapshot (id, version, body, thresholds) VALUES (1, ?1, ?2, ?3)
     ON CONFLICT(id) DO UPDATE SET version = excluded.version, body = excluded.body, thresholds = excluded.thresholds`
  )
    .bind(version, body, JSON.stringify(t))
    .run();
  // このデータセンターのキャッシュは消す（ほかの場所の版番号は最大 30 秒で入れ替わる）
  await purge(origin, '/v1/list');
  await purge(origin, '/v1/version');
  return { version, body };
}

function cacheKey(origin, path, v) {
  const u = new URL(path, origin);
  if (v) u.searchParams.set('v', v);
  return new Request(u.toString(), { method: 'GET' });
}

async function purge(origin, path) {
  if (origin && typeof caches !== 'undefined') await caches.default.delete(cacheKey(origin, path));
}

// 版番号つきの URL はその版の中身で固定なので、長くキャッシュしてよい
async function cached(request, ctx, key, seconds, build) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  let res = cache ? await cache.match(key) : null;
  if (!res) {
    const { body, etag } = await build();
    res = new Response(body, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${seconds}`,
        ...(etag ? { ETag: etag } : {}),
        ...CORS,
      },
    });
    if (cache) {
      const put = cache.put(key, res.clone());
      if (ctx && ctx.waitUntil) ctx.waitUntil(put);
      else await put;
    }
  }
  const inm = request.headers.get('If-None-Match');
  if (inm && res.headers.get('ETag') && inm === res.headers.get('ETag')) {
    return new Response(null, { status: 304, headers: { ETag: res.headers.get('ETag'), ...CORS } });
  }
  return res;
}

async function currentSnapshot(env, origin) {
  let snap = await env.DB.prepare('SELECT version, body, thresholds FROM snapshot WHERE id = 1').first();
  if (!snap || snap.thresholds !== JSON.stringify(await loadThresholds(env))) snap = await rebuildSnapshot(env, origin);
  return snap;
}

async function currentConfig(env) {
  return (await env.DB.prepare('SELECT version, body FROM config WHERE id = 1').first()) || { version: 0, body: '{}' };
}

async function getVersion(request, env, ctx) {
  return cached(request, ctx, cacheKey(request.url, '/v1/version'), VERSION_CACHE_SECONDS, async () => {
    const snap = await currentSnapshot(env, request.url);
    const conf = await currentConfig(env);
    const body = JSON.parse(conf.body);
    return {
      body: JSON.stringify({
        list: snap.version,
        config: conf.version,
        checkSeconds: body.checkSeconds || DEFAULT_CHECK_SECONDS,
      }),
    };
  });
}

async function getConfig(request, env, ctx) {
  const v = new URL(request.url).searchParams.get('v');
  return cached(request, ctx, cacheKey(request.url, '/v1/config', v), v ? 86400 : VERSION_CACHE_SECONDS, async () => {
    const conf = await currentConfig(env);
    return { body: JSON.stringify({ version: conf.version, config: JSON.parse(conf.body) }), etag: `"c${conf.version}"` };
  });
}

async function postAdminConfig(request, env) {
  if (!authorized(request, env)) return json({ ok: false, error: 'unauthorized' }, 401);
  const body = await readBody(request);
  if (!body || !body.config || typeof body.config !== 'object') return json({ ok: false, error: 'bad_request' }, 400);
  const resets = Object.keys(body.config).filter((k) => body.config[k] === null);
  const given = Object.fromEntries(Object.entries(body.config).filter(([, v]) => v !== null));
  const { config, errors } = validateConfig(given);
  if (errors.length) return json({ ok: false, error: 'invalid', fields: errors }, 400);
  // 部分更新: 送った項目だけ変える。null を送った項目は初期値に戻す
  const cur = JSON.parse((await currentConfig(env)).body);
  const next = Object.assign({}, cur, config);
  for (const k of resets) delete next[k];
  const version = Date.now();
  await env.DB.prepare(
    `INSERT INTO config (id, version, body) VALUES (1, ?1, ?2)
     ON CONFLICT(id) DO UPDATE SET version = excluded.version, body = excluded.body`
  )
    .bind(version, JSON.stringify(next))
    .run();
  await purge(request.url, '/v1/version');
  // しきい値が変わったら、配布リストをすぐ作り直す（下げた分はすぐ配り、上げて届かなくなった語は外す。仕様 2.18）
  if (JSON.stringify(thresholds(env, cur)) !== JSON.stringify(thresholds(env, next))) {
    await rebuildSnapshot(env, request.url);
    await purge(request.url, '/v1/entries');
  }
  return json({ ok: true, version, config: next, thresholds: thresholds(env, next) });
}

async function getList(request, env, ctx) {
  const v = new URL(request.url).searchParams.get('v');
  return cached(request, ctx, cacheKey(request.url, '/v1/list', v), v ? 86400 : LIST_CACHE_SECONDS, async () => {
    const snap = await currentSnapshot(env, request.url);
    return { body: snap.body, etag: `"${snap.version}"` };
  });
}

// ---- 登録サイトの語一覧（仕様 2.16） ----
// 語そのものは返さない。種類・登録した人数・状態だけ。確認待ちの人数も変わるので短めにキャッシュする
const ENTRIES_CACHE_SECONDS = 60;
const ENTRIES_LIMIT = 3000;

async function getEntries(request, env, ctx) {
  return cached(request, ctx, cacheKey(request.url, '/v1/entries'), ENTRIES_CACHE_SECONDS, async () => {
    const t = await loadThresholds(env);
    const { results } = await env.DB.prepare(
      `SELECT rowid AS id, kind, adds, wrongs, dev, dev_removed, held FROM entries
       WHERE dev_removed = 0 AND ((kind = 'spoiler' AND (adds > 0 OR dev = 1)) OR (kind = 'related' AND dev = 1))
       ORDER BY rowid DESC LIMIT ?`
    )
      .bind(ENTRIES_LIMIT)
      .all();
    const entries = [];
    const counts = { spoiler: 0, related: 0, pending: 0 };
    for (const r of results) {
      const published = isPublished(r, t);
      // 「間違い」で外れた語と、人数がそろっても配らない語（held）は出さない（「あと 1 人」と言えないので）
      if (!published && (r.held || wordRemoved(r, t))) continue;
      if (published) counts[r.kind] += 1;
      else counts.pending += 1;
      entries.push({ id: r.id, kind: r.kind, reporters: r.adds, status: published ? 'published' : 'pending', dev: !!r.dev });
    }
    // addThreshold は確定語のしきい値（古い登録サイト向け）。種類ごとの値は addThresholds
    return { body: JSON.stringify({ ok: true, addThreshold: t.add.spoiler, addThresholds: t.add, counts, entries }) };
  });
}

// ---- 報告 ----

// 匿名 ID は作り放題なので、同じ場所からの送りすぎは Cloudflare のしくみで止める（wrangler.toml の [[ratelimits]]。IP アドレスは保存しない）。
// 429 だと拡張機能は「今日はここまで」と受け取るので、少しあとで送り直す 503 を返す。設定を消したときと、ローカルのテストでは止めない
async function underLimit(request, env) {
  if (!env.PER_ADDRESS) return true;
  const { success } = await env.PER_ADDRESS.limit({ key: network(request.headers.get('CF-Connecting-IP') || 'none') });
  return success;
}
// IPv6 では、ひとつの回線がうしろの 4 組を自由に変えられるので、前の 4 組（/64）だけを見る
export function network(ip) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::').map((s) => (s ? s.split(':') : []));
  return (tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head).slice(0, 4).join(':');
}

async function postReport(request, env) {
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const { uid, kind, action } = body;
  if (typeof uid !== 'string' || !UID_RE.test(uid)) return json({ ok: false, error: 'bad_uid' }, 400);
  if (!KINDS.includes(kind)) return json({ ok: false, error: 'bad_kind' }, 400);
  if (typeof action !== 'string' || !Object.hasOwn(ACTIONS, action)) return json({ ok: false, error: 'bad_action' }, 400);
  const value = normalizeValue(kind, body.value);
  if (!value) return json({ ok: false, error: 'bad_value' }, 400);
  if (!(await underLimit(request, env))) return json({ ok: false, error: 'busy' }, 503);

  const t = await loadThresholds(env);
  const reporter = await reporterKey(uid, env);
  const db = env.DB;

  // 1 日の送信回数の上限
  const usage = await db
    .prepare(
      `INSERT INTO daily_usage (reporter, day, count) VALUES (?1, ?2, 1)
       ON CONFLICT(reporter, day) DO UPDATE SET count = count + 1
       RETURNING count`
    )
    .bind(reporter, today())
    .first();
  if (usage && usage.count > t.dailyLimit) {
    return json({ ok: false, error: 'rate_limited' }, 429);
  }

  const before = await db
    .prepare('SELECT adds, wrongs, dev, dev_removed, held FROM entries WHERE kind = ?1 AND value = ?2')
    .bind(kind, value)
    .first();
  const prev = await db
    .prepare('SELECT vote FROM reports WHERE kind = ?1 AND value = ?2 AND reporter = ?3')
    .bind(kind, value, reporter)
    .first();
  const oldVote = prev ? prev.vote : 0;
  let newVote = ACTIONS[action];
  // まだ登録がそろっていない語への「間違い」は数えない（これから登録される語を、先回りして封じられないように）。
  // 自分で登録した語なら、登録の取り消しとして扱う。いちど配られて外れた語への票は、そのまま数える
  if (newVote === -1 && oldVote !== -1 && !reached(before, t, kind)) {
    if (oldVote !== 1) return json({ ok: true, reporters: before ? before.adds : 0, published: false });
    newVote = 0;
  }

  // 配る・配らないが変わる票には、配布リストへの「古い」の印も付ける。作り直す前に失敗しても、次に版番号を聞かれたときに
  // 作り直す（currentSnapshot）。票と別に書くと、そのあいだの失敗では、送り直しても（もう数えた票なので）作り直しにならない
  const stale = db.prepare("UPDATE snapshot SET thresholds = '' WHERE id = 1");
  let marked = false;
  if (oldVote !== newVote) {
    const stmts = [];
    if (newVote === 0) {
      stmts.push(
        db.prepare('DELETE FROM reports WHERE kind = ?1 AND value = ?2 AND reporter = ?3').bind(kind, value, reporter)
      );
    } else {
      stmts.push(
        db
          .prepare(
            `INSERT INTO reports (kind, value, reporter, vote, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(kind, value, reporter) DO UPDATE SET vote = excluded.vote, created_at = excluded.created_at`
          )
          .bind(kind, value, reporter, newVote, Date.now())
      );
    }
    // 人数は差分で足し引きせず、同じトランザクション内で reports から数え直す
    // （同じ人の同時送信で人数が水増しされないようにする）
    stmts.push(
      // ありふれた言葉と、運営が「FF14 の話題の語」にしている語は、止めておく（held。isPublished）。
      // 前からある行も、登録のたびに見直す（held を足す前に入った行や、あとから話題の語になった語のため）
      db
        .prepare(
          `INSERT INTO entries (kind, value, held) VALUES (?1, ?2, CASE WHEN ?3 = 1 OR (?1 = 'spoiler' AND EXISTS (
             SELECT 1 FROM entries WHERE kind = 'related' AND value IN (?2, ?4) AND dev = 1 AND dev_removed = 0)) THEN 1 ELSE 0 END)
           ON CONFLICT(kind, value) DO UPDATE SET held = 1 WHERE excluded.held = 1`
        )
        .bind(kind, value, (kind === 'spoiler' || kind === 'related') && isEveryday(value) ? 1 : 0, kind === 'spoiler' ? bareWord(value) : value),
      db
        .prepare(
          `UPDATE entries SET
             adds   = (SELECT COUNT(*) FROM reports WHERE kind = ?1 AND value = ?2 AND vote = 1),
             wrongs = (SELECT COUNT(*) FROM reports WHERE kind = ?1 AND value = ?2 AND vote = -1)
           WHERE kind = ?1 AND value = ?2`
        )
        .bind(kind, value)
    );
    const { adds, wrongs } = before || { adds: 0, wrongs: 0 };
    const next = { ...before, adds: adds + (newVote === 1) - (oldVote === 1), wrongs: wrongs + (newVote === -1) - (oldVote === -1) };
    marked = isPublished(next, t, kind) !== isPublished(before, t, kind);
    if (marked) stmts.push(stale);
    await db.batch(stmts);
  }

  const after = await db
    .prepare('SELECT adds, wrongs, dev, dev_removed, held FROM entries WHERE kind = ?1 AND value = ?2')
    .bind(kind, value)
    .first();
  const published = isPublished(after, t, kind);
  if (published !== isPublished(before, t, kind)) {
    if (!marked) await stale.run(); // 同時に届いた票や、止めておく語（held）になったことで変わった
    await rebuildSnapshot(env, request.url);
  }

  // 返すのは件数だけ（語の一覧は返さない。仕様 2.5）
  return json({ ok: true, reporters: after ? after.adds : 0, published });
}

// ---- 計測 ----

async function postMetrics(request, env) {
  const body = await readBody(request);
  if (!body || typeof body.uid !== 'string' || !UID_RE.test(body.uid)) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  if (!(await underLimit(request, env))) return json({ ok: false, error: 'busy' }, 503);
  const data = JSON.stringify(body.metrics ?? {});
  if (data.length > 4096) return json({ ok: false, error: 'too_large' }, 413);
  const reporter = await reporterKey(body.uid, env);
  await env.DB.prepare(
    `INSERT INTO metrics (reporter, day, data) VALUES (?1, ?2, ?3)
     ON CONFLICT(reporter, day) DO UPDATE SET data = excluded.data`
  )
    .bind(reporter, today(), data)
    .run();
  return json({ ok: true });
}

// ---- 開発者用 ----

async function postAdminEntries(request, env) {
  if (!authorized(request, env)) return json({ ok: false, error: 'unauthorized' }, 401);
  const body = await readBody(request);
  if (!body || !Array.isArray(body.entries)) return json({ ok: false, error: 'bad_request' }, 400);
  const stmts = [];
  let applied = 0;
  const rejected = [];
  for (const e of body.entries) {
    if (!KINDS.includes(e.kind)) {
      rejected.push(e);
      continue;
    }
    const value = normalizeValue(e.kind, e.value, { dev: true });
    if (!value) {
      rejected.push(e);
      continue;
    }
    const removed = e.remove ? 1 : 0;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO entries (kind, value, dev, dev_removed) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(kind, value) DO UPDATE SET dev = excluded.dev, dev_removed = excluded.dev_removed`
      ).bind(e.kind, value, removed ? 0 : 1, removed)
    );
    // 話題の語にした語は、みんなの登録がもうそろっていても、ネタバレ語としては配らない
    if (e.kind === 'related' && !removed) {
      stmts.push(env.DB.prepare(`UPDATE entries SET held = 1 WHERE kind = 'spoiler' AND value = ?1 AND dev = 0`).bind(value));
    }
    applied++;
  }
  if (stmts.length) await env.DB.batch(stmts);
  const snap = await rebuildSnapshot(env, request.url);
  return json({ ok: true, applied, rejected: rejected.length, version: snap.version });
}

async function getAdminSummary(request, env) {
  if (!authorized(request, env)) return json({ ok: false, error: 'unauthorized' }, 401);
  const t = await loadThresholds(env);
  const { results: entries } = await env.DB.prepare(
    'SELECT kind, value, adds, wrongs, dev, dev_removed, held FROM entries ORDER BY adds DESC LIMIT 1000'
  ).all();
  const { results: metrics } = await env.DB.prepare(
    'SELECT day, COUNT(*) AS users, GROUP_CONCAT(data, char(10)) AS data FROM metrics GROUP BY day ORDER BY day DESC LIMIT 31'
  ).all();
  return json({
    ok: true,
    thresholds: t,
    entries: entries.map((r) => ({ ...r, published: isPublished(r, t) })),
    metrics: metrics.map((m) => ({ day: m.day, users: m.users, data: (m.data || '').split('\n').map((s) => JSON.parse(s)) })),
  });
}

// 外部の語リストを 1 回取り込む。もう配っている語かどうかは、配布リストと同じ決まりで見る
async function importOnce(env, url, force = false) {
  const t = await loadThresholds(env);
  return runImport(env, { force, published: (row) => isPublished(row, t), rebuild: (e) => rebuildSnapshot(e, url) });
}

async function postAdminImport(request, env) {
  if (!authorized(request, env)) return json({ ok: false, error: 'unauthorized' }, 401);
  const force = new URL(request.url).searchParams.get('force') === '1';
  const result = await importOnce(env, request.url, force);
  if (result.added) await purge(request.url, '/v1/entries');
  return json({ ok: true, ...result });
}

export default {
  // 15 分ごとの取り込み。キャッシュは版番号が最大 30 秒で入れ替わるので、ここでは消さない
  async scheduled(event, env, ctx) {
    const result = await importOnce(env, null);
    console.log('import', JSON.stringify(result));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      if (request.method === 'GET' && url.pathname === '/v1/version') return await getVersion(request, env, ctx);
      if (request.method === 'GET' && url.pathname === '/v1/list') return await getList(request, env, ctx);
      if (request.method === 'GET' && url.pathname === '/v1/config') return await getConfig(request, env, ctx);
      if (request.method === 'GET' && url.pathname === '/v1/entries') return await getEntries(request, env, ctx);
      // 登録・報告・計測は、拡張機能からだけ受け付ける。Web ページを開いた人のブラウザーから、本人の知らないうちに票を入れさせられないように
      const from = request.headers.get('Origin');
      if (request.method === 'POST' && from && !from.startsWith('chrome-extension://') && !url.pathname.startsWith('/v1/admin/')) {
        return json({ ok: false, error: 'forbidden' }, 403);
      }
      if (request.method === 'POST' && url.pathname === '/v1/admin/config') return await postAdminConfig(request, env);
      if (request.method === 'POST' && url.pathname === '/v1/report') return await postReport(request, env);
      if (request.method === 'POST' && url.pathname === '/v1/metrics') return await postMetrics(request, env);
      if (request.method === 'POST' && url.pathname === '/v1/admin/entries') return await postAdminEntries(request, env);
      if (request.method === 'GET' && url.pathname === '/v1/admin/summary') return await getAdminSummary(request, env);
      if (request.method === 'POST' && url.pathname === '/v1/admin/import') return await postAdminImport(request, env);
      return json({ ok: false, error: 'not_found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ ok: false, error: 'internal' }, 500);
    }
  },
};
