// 共有サーバー（Cloudflare Workers + D1）。仕様 2.9 / 2.10 / 2.13 / 5.2。
//
// GET  /v1/list            配布リスト（難読化済み）。Cache API で 5 分キャッシュ
// POST /v1/report          語・FF14 勢の登録 / 「間違い」報告 / 自分の登録の取り消し
// POST /v1/metrics         匿名の計測データ（ユーザーが選んだ場合だけ）
// POST /v1/admin/entries   開発者による登録・取り消し（即時反映。要 ADMIN_TOKEN）
// GET  /v1/admin/summary   集計の確認（要 ADMIN_TOKEN）

import { normalize, MIN_USER_WORD_LENGTH, MAX_WORD_LENGTH } from './normalize.js';

export const KINDS = ['spoiler', 'related', 'author'];
const ACTIONS = { add: 1, wrong: -1, retract: 0 };
const UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HANDLE_RE = /^[a-z0-9_]{1,15}$/;
const LIST_CACHE_SECONDS = 300;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, If-None-Match',
  'Access-Control-Max-Age': '86400',
};

export function thresholds(env) {
  const int = (v, d) => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : d;
  };
  return {
    add: int(env.ADD_THRESHOLD, 2),
    remove: int(env.REMOVE_THRESHOLD, 5),
    dailyLimit: int(env.DAILY_LIMIT, 50),
  };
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
  for (const b of bytes) bin += String.fromCharCode(b);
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
  const v = normalize(raw);
  const len = [...v].length;
  if (len === 0 || len > MAX_WORD_LENGTH) return null;
  if (!dev && len < MIN_USER_WORD_LENGTH) return null;
  return v;
}

function isPublished(row, t) {
  if (!row) return false;
  if (row.dev_removed) return false;
  if (row.dev) return true;
  return row.adds >= t.add && row.wrongs < t.remove;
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
  const t = thresholds(env);
  const { results } = await env.DB.prepare(
    `SELECT kind, value FROM entries
      WHERE dev_removed = 0 AND (dev = 1 OR (adds >= ?1 AND wrongs < ?2))
      ORDER BY kind, value`
  )
    .bind(t.add, t.remove)
    .all();
  const lists = { spoiler: [], related: [], author: [] };
  for (const r of results) lists[r.kind]?.push(r.value);
  const version = Date.now();
  const body = JSON.stringify({
    version,
    spoiler: obfuscate(lists.spoiler),
    related: obfuscate(lists.related),
    authors: obfuscate(lists.author),
    counts: { spoiler: lists.spoiler.length, related: lists.related.length, authors: lists.author.length },
    config: { dailyLimit: t.dailyLimit },
  });
  await env.DB.prepare(
    `INSERT INTO snapshot (id, version, body, thresholds) VALUES (1, ?1, ?2, ?3)
     ON CONFLICT(id) DO UPDATE SET version = excluded.version, body = excluded.body, thresholds = excluded.thresholds`
  )
    .bind(version, body, JSON.stringify(t))
    .run();
  // このデータセンターのキャッシュは消す（ほかの場所のキャッシュは最大 5 分で入れ替わる）
  if (origin && typeof caches !== 'undefined') await caches.default.delete(listCacheKey(origin));
  return { version, body };
}

function listCacheKey(origin) {
  return new Request(new URL('/v1/list', origin).toString(), { method: 'GET' });
}

async function getList(request, env, ctx) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = listCacheKey(request.url);
  let res = cache ? await cache.match(cacheKey) : null;
  if (!res) {
    let snap = await env.DB.prepare('SELECT version, body, thresholds FROM snapshot WHERE id = 1').first();
    if (!snap || snap.thresholds !== JSON.stringify(thresholds(env))) {
      snap = await rebuildSnapshot(env, request.url);
    }
    res = new Response(snap.body, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${LIST_CACHE_SECONDS}`,
        ETag: `"${snap.version}"`,
        ...CORS,
      },
    });
    if (cache) {
      const put = cache.put(cacheKey, res.clone());
      if (ctx && ctx.waitUntil) ctx.waitUntil(put);
      else await put;
    }
  }
  const inm = request.headers.get('If-None-Match');
  if (inm && inm === res.headers.get('ETag')) {
    return new Response(null, { status: 304, headers: { ETag: res.headers.get('ETag'), ...CORS } });
  }
  return res;
}

// ---- 報告 ----

async function postReport(request, env) {
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const { uid, kind, action } = body;
  if (typeof uid !== 'string' || !UID_RE.test(uid)) return json({ ok: false, error: 'bad_uid' }, 400);
  if (!KINDS.includes(kind)) return json({ ok: false, error: 'bad_kind' }, 400);
  if (!(action in ACTIONS)) return json({ ok: false, error: 'bad_action' }, 400);
  const value = normalizeValue(kind, body.value);
  if (!value) return json({ ok: false, error: 'bad_value' }, 400);

  const t = thresholds(env);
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
    .prepare('SELECT adds, wrongs, dev, dev_removed FROM entries WHERE kind = ?1 AND value = ?2')
    .bind(kind, value)
    .first();
  const prev = await db
    .prepare('SELECT vote FROM reports WHERE kind = ?1 AND value = ?2 AND reporter = ?3')
    .bind(kind, value, reporter)
    .first();
  const oldVote = prev ? prev.vote : 0;
  const newVote = ACTIONS[action];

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
      db.prepare('INSERT INTO entries (kind, value) VALUES (?1, ?2) ON CONFLICT(kind, value) DO NOTHING').bind(kind, value),
      db
        .prepare(
          `UPDATE entries SET
             adds   = (SELECT COUNT(*) FROM reports WHERE kind = ?1 AND value = ?2 AND vote = 1),
             wrongs = (SELECT COUNT(*) FROM reports WHERE kind = ?1 AND value = ?2 AND vote = -1)
           WHERE kind = ?1 AND value = ?2`
        )
        .bind(kind, value)
    );
    await db.batch(stmts);
  }

  const after = await db
    .prepare('SELECT adds, wrongs, dev, dev_removed FROM entries WHERE kind = ?1 AND value = ?2')
    .bind(kind, value)
    .first();
  const published = isPublished(after, t);
  if (published !== isPublished(before, t)) await rebuildSnapshot(env, request.url);

  // 返すのは件数だけ（語の一覧は返さない。仕様 2.5）
  return json({ ok: true, reporters: after ? after.adds : 0, published });
}

// ---- 計測 ----

async function postMetrics(request, env) {
  const body = await readBody(request);
  if (!body || typeof body.uid !== 'string' || !UID_RE.test(body.uid)) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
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
  }
  if (stmts.length) await env.DB.batch(stmts);
  const snap = await rebuildSnapshot(env, request.url);
  return json({ ok: true, applied: stmts.length, rejected: rejected.length, version: snap.version });
}

async function getAdminSummary(request, env) {
  if (!authorized(request, env)) return json({ ok: false, error: 'unauthorized' }, 401);
  const t = thresholds(env);
  const { results: entries } = await env.DB.prepare(
    'SELECT kind, value, adds, wrongs, dev, dev_removed FROM entries ORDER BY adds DESC LIMIT 1000'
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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      if (request.method === 'GET' && url.pathname === '/v1/list') return await getList(request, env, ctx);
      if (request.method === 'POST' && url.pathname === '/v1/report') return await postReport(request, env);
      if (request.method === 'POST' && url.pathname === '/v1/metrics') return await postMetrics(request, env);
      if (request.method === 'POST' && url.pathname === '/v1/admin/entries') return await postAdminEntries(request, env);
      if (request.method === 'GET' && url.pathname === '/v1/admin/summary') return await getAdminSummary(request, env);
      return json({ ok: false, error: 'not_found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ ok: false, error: 'internal' }, 500);
    }
  },
};
