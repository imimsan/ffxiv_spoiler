// 外部の語リスト（Google Drive に置いたテキスト）を定期的に取り込む。
//
// ファイルの形式（UTF-8）:
//   1 行目  "# updated <ISO 時刻>"
//   2 行目〜 語<TAB>件数<TAB>確定|関連
//
// 方針:
// - 足すだけ。配っている語・開発者が取り消した語は変えない・消さない。
//   だれかが先に登録して確認待ちになっている語は、同じ種類なら開発者の登録に上げる
//   （上げないと、だれかが 1 回登録しただけで、その語の取り込みがずっと止まる）
// - 件数がしきい値未満・形のおかしい行・長すぎる語・URL・ありふれた言葉などは捨てる
// - 1 回に足す数に上限を置く。ファイルが前回と同じなら何もしない
// - 足した語は開発者の登録（dev = 1）と同じ扱いで即時配布し、imports 表に出どころを残す
//   （取り消しは /v1/admin/entries に remove: true で送る）

import { isEveryday } from './everyday.js';
import { normalize, MIN_USER_WORD_LENGTH } from './normalize.js';

export const IMPORT_SOURCE = 'drive';
const KIND_MAP = { 確定: 'spoiler', 関連: 'related', spoiler: 'spoiler', related: 'related' };
const MAX_FILE_BYTES = 256 * 1024;
const MAX_IMPORT_WORD_LENGTH = 30;
const FILE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

function int(v, d, min, max) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
}

/** wrangler.toml の [vars] から取り込みの設定を読む */
export function importSettings(env) {
  const fileId = typeof env.IMPORT_FILE_ID === 'string' ? env.IMPORT_FILE_ID.trim() : '';
  return {
    fileId: FILE_ID_RE.test(fileId) ? fileId : '',
    minCount: int(env.IMPORT_MIN_COUNT, 5, 1, 1000000),
    maxPerRun: int(env.IMPORT_MAX_PER_RUN, 30, 0, 500),
  };
}

export function driveUrl(fileId) {
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download`;
}

// 語として明らかにおかしいもの
function junk(word) {
  if (/[\u0000-\u001f\u007f]/.test(word)) return true; // 制御文字
  if (/https?:|www\.|\.(com|jp|net|org)\b/i.test(word)) return true; // URL
  if (/[@#<>{}\[\]\\|`"]/.test(word)) return true; // 記号（アカウント・タグ・HTML など）
  if (!/[\p{L}]/u.test(word)) return true; // 文字を 1 つも含まない（数字・記号だけ）
  return false;
}

/**
 * ファイルの中身を読む。戻り値: { ok, updated, entries: [{ kind, value, count }], skipped: { reason: 件数 } }
 * entries は件数の多い順。同じ語が 2 回あれば件数の多い方だけ残す
 */
export function parseKeywordFile(text, { minCount = 5 } = {}) {
  const skipped = {};
  const skip = (reason) => (skipped[reason] = (skipped[reason] || 0) + 1);
  if (typeof text !== 'string') return { ok: false, error: 'not_text', updated: null, entries: [], skipped };
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const head = (lines[0] || '').trim();
  const m = head.match(/^#\s*updated\s+(\S+)/i);
  if (!m) return { ok: false, error: 'bad_header', updated: null, entries: [], skipped };
  const updated = m[1];

  const best = new Map();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const cols = lines[i].split('\t').map((s) => s.trim());
    if (cols.length !== 3) {
      skip('bad_line');
      continue;
    }
    const [rawWord, rawCount, rawKind] = cols;
    const kind = KIND_MAP[rawKind];
    if (!kind) {
      skip('bad_kind');
      continue;
    }
    if (!/^\d{1,9}$/.test(rawCount)) {
      skip('bad_count');
      continue;
    }
    const count = Number(rawCount);
    if (count < minCount) {
      skip('low_count');
      continue;
    }
    if (!rawWord || [...rawWord].length > MAX_IMPORT_WORD_LENGTH || junk(rawWord)) {
      skip('bad_word');
      continue;
    }
    const value = normalize(rawWord);
    const len = [...value].length;
    if (len < MIN_USER_WORD_LENGTH || len > MAX_IMPORT_WORD_LENGTH) {
      skip('bad_word');
      continue;
    }
    const prev = best.get(value);
    if (prev) {
      skip('duplicate');
      // 同じ語が確定と関連の両方にあれば確定を優先する
      if (prev.kind === 'spoiler' && kind === 'related') continue;
      if (prev.kind === kind && prev.count >= count) continue;
    }
    best.set(value, { kind, value, count });
  }
  const entries = [...best.values()].sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));
  return { ok: true, updated, entries, skipped };
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 読んだ語を足す。配っている語・取り消した語には触らない（同じ種類で確認待ちの語だけ、開発者の登録に上げる）。
 * published は、その行をもう配っているか（index.js の isPublished）。みんなの登録で配っている語まで上げると、「間違い」の票で外せなくなる
 * 戻り値: { added: [{ kind, value, count }], existing, overCap, everyday }
 */
export async function mergeEntries(db, entries, { maxPerRun = 30, updated = null, now = Date.now(), published = () => false } = {}) {
  const added = [];
  let existing = 0;
  let overCap = 0;
  let everyday = 0;
  const stmts = [];
  // 1 語ずつ問い合わせない（無料プランでは 1 回の実行で 50 回までなので、44 語を超えると毎回失敗していた）
  const { results } = await db
    .prepare(
      `SELECT kind, value, adds, wrongs, dev, dev_removed, held FROM entries
        WHERE kind IN ('spoiler', 'related') AND value IN (SELECT value FROM json_each(?1))`
    )
    .bind(JSON.stringify(entries.map((e) => e.value)))
    .all();
  const rows = new Map();
  for (const r of results) rows.set(r.value, (rows.get(r.value) || []).concat(r));
  for (const e of entries) {
    const found = rows.get(e.value);
    // 「間違い」の票が多い語は、開発者の登録には上げない
    const waiting =
      found && found.length === 1 && found[0].kind === e.kind && !found[0].dev && !found[0].dev_removed && !published(found[0]) &&
      (!found[0].wrongs || found[0].wrongs * 2 < found[0].adds);
    if (found && !waiting) {
      existing += 1;
      continue;
    }
    if (added.length >= maxPerRun) {
      overCap += 1;
      continue;
    }
    // ありふれた言葉は足さない（開発者の登録になると、「間違い」の票でも外れないため）
    if (isEveryday(e.value)) {
      everyday += 1;
      continue;
    }
    added.push(e);
    // 同時に開発者が取り消していたら何もしない
    stmts.push(
      db
        .prepare(
          `INSERT INTO entries (kind, value, dev) VALUES (?1, ?2, 1)
           ON CONFLICT(kind, value) DO UPDATE SET dev = 1 WHERE dev_removed = 0`
        )
        .bind(e.kind, e.value),
      db
        .prepare(
          `INSERT INTO imports (kind, value, count, source, file_updated, imported_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
           ON CONFLICT(kind, value) DO NOTHING`
        )
        .bind(e.kind, e.value, e.count, IMPORT_SOURCE, updated, now)
    );
  }
  if (stmts.length) await db.batch(stmts);
  return { added, existing, overCap, everyday };
}

async function publishPending(db) {
  const row = await db
    .prepare(
      `SELECT (SELECT MAX(imported_at) FROM imports) AS imported, (SELECT version FROM snapshot WHERE id = 1) AS published`
    )
    .first();
  return !!(row && row.imported && (!row.published || row.imported > row.published));
}

async function saveState(db, state) {
  await db
    .prepare(
      `INSERT INTO import_state (id, file_hash, file_updated, last_run_at, last_status, last_added, last_detail)
       VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(id) DO UPDATE SET
         file_hash = CASE WHEN ?7 = 1 THEN NULL ELSE COALESCE(excluded.file_hash, import_state.file_hash) END,
         file_updated = COALESCE(excluded.file_updated, import_state.file_updated),
         last_run_at = excluded.last_run_at, last_status = excluded.last_status,
         last_added = excluded.last_added, last_detail = excluded.last_detail`
    )
    .bind(
      state.hash ?? null,
      state.updated ?? null,
      state.now,
      state.status,
      state.added ?? 0,
      JSON.stringify(state.detail ?? {}),
      state.clearHash ? 1 : 0
    )
    .run();
}

/**
 * 1 回分の取り込み。cron と /v1/admin/import から呼ぶ。
 * rebuild は配布リストを作り直す関数（index.js の rebuildSnapshot）、published はその行をもう配っているか（同 isPublished）
 */
export async function runImport(env, { fetchImpl = fetch, rebuild, published, force = false, now = Date.now() } = {}) {
  const s = importSettings(env);
  if (!s.fileId) return { status: 'disabled' };
  const db = env.DB;
  const done = async (status, extra = {}) => {
    await saveState(db, { now, status, ...extra });
    return { status, ...extra };
  };

  let text;
  try {
    const res = await fetchImpl(driveUrl(s.fileId), { redirect: 'follow', headers: { Accept: 'text/plain' } });
    const finalUrl = res.url || '';
    const type = res.headers.get('Content-Type') || '';
    if (/accounts\.google\.com/.test(finalUrl) || res.status === 401 || res.status === 403) {
      return await done('not_public', { detail: { http: res.status } });
    }
    if (!res.ok) return await done('fetch_failed', { detail: { http: res.status } });
    if (/text\/html/i.test(type)) return await done('not_public', { detail: { http: res.status, type } });
    const len = parseInt(res.headers.get('Content-Length') || '0', 10);
    if (len > MAX_FILE_BYTES) return await done('too_large', { detail: { bytes: len } });
    text = await res.text();
    if (new TextEncoder().encode(text).length > MAX_FILE_BYTES) return await done('too_large');
  } catch (e) {
    return await done('fetch_failed', { detail: { error: String(e && e.message ? e.message : e).slice(0, 200) } });
  }

  const hash = await sha256Hex(text);
  const state = await db.prepare('SELECT file_hash FROM import_state WHERE id = 1').first();
  if (!force && state && state.file_hash === hash) return await done('unchanged', { hash });

  const parsed = parseKeywordFile(text, { minCount: s.minCount });
  if (!parsed.ok) return await done(parsed.error, { detail: { skipped: parsed.skipped } });

  const merged = await mergeEntries(db, parsed.entries, { maxPerRun: s.maxPerRun, updated: parsed.updated, now, published });
  // 足した語があるとき、または前の回で足したのに配布リストを作り直せずに終わっていたとき
  // （取り込んだ時刻が配布リストの版より新しい）は作り直す
  if (rebuild && (merged.added.length || (await publishPending(db)))) await rebuild(env);
  return await done('ok', {
    // 上限で足しきれなかった語があるときは、保存した中身の記録を消して次の回も同じファイルを読み直す
    hash: merged.overCap ? null : hash,
    clearHash: merged.overCap > 0,
    updated: parsed.updated,
    added: merged.added.length,
    detail: {
      candidates: parsed.entries.length,
      existing: merged.existing,
      overCap: merged.overCap,
      everyday: merged.everyday,
      skipped: parsed.skipped,
    },
  });
}
