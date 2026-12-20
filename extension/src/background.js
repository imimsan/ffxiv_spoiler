// バックグラウンド（Service Worker）。
// - 共有サーバーから配布リストを定期取得する（仕様 2.9 / 2.13）
// - 語・FF14 勢の登録をサーバーへ送る（語・種類・匿名 ID だけ。仕様 2.9）
// - 右クリックメニュー「ネタバレに追加」（仕様 2.4）
// - 外部登録サイトからのメッセージを受ける（externally_connectable。仕様 2.4）
// - 計測データをまとめる（仕様 2.12 / 5.5）
// storage.local への書き込みはここに集め、コンテンツスクリプトはメッセージで依頼する。
importScripts('shared/normalize.js', 'shared/obfuscate.js', 'shared/brand.js', 'shared/config.js', 'shared/remote-config.js', 'data/initial-lists.js');

const SF = globalThis.SF;
const C = SF.CONFIG;
const MAX_MANUAL_HIDDEN = 3000;
const MAX_PENDING = 200;

// ---------- storage ヘルパー ----------

const store = {
  async get(keys) {
    return chrome.storage.local.get(keys);
  },
  async set(obj) {
    return chrome.storage.local.set(obj);
  },
};

// 直列化して書き込みの取り合いを防ぐ
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function getUid() {
  const { uid } = await store.get('uid');
  if (uid) return uid;
  const id = crypto.randomUUID();
  await store.set({ uid: id });
  return id;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// ---------- 初期化 ----------

chrome.runtime.onInstalled.addListener(async (details) => {
  // 初めて入れたときは、ようこそ画面でレベルを選んでもらう
  if (details && details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome/welcome.html') });
    // 入れる前から開いていた X のタブにも、再読み込みなしで効かせる（仕様 2.20）
    injectIntoOpenTabs();
  }
  // レベルは自分で選ぶまで遠隔設定の初期レベルを使う（levelChosen が付くまで）
  const { settings } = await store.get('settings');
  if (!settings) {
    await store.set({ settings: { sendMetrics: false } });
  }
  await getUid();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'sf-add-spoiler',
      title: 'ネタバレに追加',
      contexts: ['selection'],
      documentUrlPatterns: ['https://x.com/*', 'https://twitter.com/*'],
    });
  });
  setupAlarms();
  sync();
});

// manifest の content_scripts と同じものを、いま開いている X のタブに差し込む。
// 入れた直後（install）だけ行う。更新のときは古いスクリプトと二重に動かないよう、何もしない
async function injectIntoOpenTabs() {
  if (!chrome.scripting || !chrome.tabs) return;
  const cs = chrome.runtime.getManifest().content_scripts[0];
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: cs.matches });
  } catch (e) {
    return;
  }
  for (const tab of tabs) {
    if (tab.discarded || !tab.id) continue;
    try {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: cs.css });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: cs.js });
    } catch (e) {
      // 読み込み中やエラーページのタブは、次に開いたときに manifest の方で動く
    }
  }
}

chrome.runtime.onStartup.addListener(() => {
  setupAlarms();
  sync();
});

async function currentConfig() {
  const { remoteConfig } = await store.get('remoteConfig');
  return SF.sanitizeConfig(remoteConfig && remoteConfig.body);
}

// X を開いていないときの同期間隔（遠隔設定）。X を表示している間はコンテンツスクリプトが確認を頼む
async function setupAlarms() {
  const config = await currentConfig();
  const a = await chrome.alarms.get('sync');
  if (!a || a.periodInMinutes !== config.idleSyncMinutes) {
    chrome.alarms.create('sync', { periodInMinutes: config.idleSyncMinutes });
  }
  if (!(await chrome.alarms.get('metrics'))) chrome.alarms.create('metrics', { periodInMinutes: 24 * 60 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sync') sync();
  if (alarm.name === 'metrics') sendMetrics();
});

// ---------- 共有サーバー ----------

// サーバーが答えないときは 10 秒で諦める（待ち続けると同期が止まったままになる）
const FETCH_TIMEOUT_MS = 10000;

async function api(path, body) {
  const res = await fetch(C.API_BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'http_' + res.status);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function getJson(path) {
  const res = await fetch(C.API_BASE + path, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error('http_' + res.status);
  return res.json();
}

// 版番号を確かめ、変わったものだけ取得する（仕様 2.15）
let syncing = null;
function sync() {
  if (!syncing) syncing = doSync().finally(() => (syncing = null));
  return syncing;
}

// 結果を返す: { ok: つながったか, changed: 新しい配布リストを受け取ったか }（ポップアップの「今すぐ更新」に出す）
async function doSync() {
  const result = { ok: false, changed: false };
  try {
    const v = await getJson('/v1/version');
    const { shared, remoteConfig } = await store.get(['shared', 'remoteConfig']);
    if (!shared || shared.version !== v.list) {
      result.changed = true;
      // 版番号つきの URL にして、古いキャッシュを使わない
      const data = await getJson(`/v1/list?v=${encodeURIComponent(v.list)}`);
      await store.set({
        shared: {
          version: data.version,
          spoiler: data.spoiler,
          related: data.related,
          authors: data.authors,
          posts: data.posts, // 「ネタバレが見えた」が 2 人以上そろった投稿の ID（2026-12-20 追加）
          counts: data.counts,
        },
      });
    }
    if (v.config && (!remoteConfig || remoteConfig.version !== v.config)) {
      const data = await getJson(`/v1/config?v=${encodeURIComponent(v.config)}`);
      await store.set({ remoteConfig: { version: data.version, body: data.config } });
      await setupAlarms();
    } else if (!v.config && remoteConfig) {
      // サーバーの設定が消えたら同梱の初期値に戻す
      await store.remove('remoteConfig');
      await setupAlarms();
    }
    // 最終確認の時刻は別のキーに置く（判定に使うキーを毎回書き換えないため）
    await store.set({ syncInfo: { checkedAt: Date.now() } });
    result.ok = true;
  } catch (e) {
    console.warn('[spoiler-umbrella] sync failed', e);
  }
  await flushPending();
  return result;
}

// X を表示している間の確認。短い間隔で何度も頼まれても、サーバーへは 25 秒に 1 回まで
const MIN_CHECK_MS = 25 * 1000;
async function check() {
  const config = await currentConfig();
  const stop = SF.stopState(config);
  if (stop && stop.reason === 'ended') return { ok: true, skipped: 'ended' };
  const { lastCheck } = await chrome.storage.session.get('lastCheck');
  if (lastCheck && Date.now() - lastCheck < MIN_CHECK_MS) return { ok: true, skipped: 'throttled' };
  await chrome.storage.session.set({ lastCheck: Date.now() });
  await sync();
  return { ok: true };
}

// 送れなかった報告は取っておき、次の同期で送り直す
async function report(kind, value, action) {
  const uid = await getUid();
  // 同じ語の未送信の報告は、新しい報告で置き換える（古い「登録」が後から届いて取り消しを上書きしないように）
  await serial(async () => {
    const { pending } = await store.get('pending');
    const list = SF.decode(pending, []);
    const rest = list.filter((p) => !(p.kind === kind && p.value === value));
    if (rest.length !== list.length) await store.set({ pending: SF.encode(rest) });
  });
  try {
    return await api('/v1/report', { uid, kind, value, action });
  } catch (e) {
    if (e.status && e.status < 500) return { ok: false, error: e.message };
    await serial(async () => {
      const { pending } = await store.get('pending');
      const list = SF.decode(pending, []);
      list.push({ kind, value, action });
      await store.set({ pending: SF.encode(list.slice(-MAX_PENDING)) });
    });
    return { ok: false, error: 'offline', queued: true };
  }
}

async function flushPending() {
  const { pending } = await store.get('pending');
  const list = SF.decode(pending, []);
  if (!list.length) return;
  const uid = await getUid();
  const rest = [];
  const now = Date.now();
  for (const item of list) {
    // 登録直後の 8 秒は送らずに待つ（その間は手元で取り消せる。仕様 2.16）
    if (item.dueAt && item.dueAt > now) {
      rest.push(item);
      continue;
    }
    try {
      const { kind, value, action } = item;
      await api('/v1/report', { uid, kind, value, action });
    } catch (e) {
      if (!e.status || e.status >= 500) rest.push(item);
    }
  }
  // 送っている間に増えた・取り消された分を反映してから書き戻す
  await serial(async () => {
    const cur = SF.decode((await store.get('pending')).pending, []);
    const key = (p) => `${p.kind}\u0000${p.value}\u0000${p.action}\u0000${p.dueAt || ''}`;
    const before = new Set(list.map(key));
    const keep = new Set(rest.map(key));
    const next = cur.filter((p) => !before.has(key(p)) || keep.has(key(p)));
    await store.set({ pending: SF.encode(next) });
  });
}

// ---------- 登録直後の取り置き（仕様 2.16） ----------

const HOLD_MS = 8000;
let holdTimer = null;
function scheduleHeldFlush(ms) {
  clearTimeout(holdTimer);
  holdTimer = setTimeout(() => flushPending().catch(() => {}), ms + 300);
}

async function holdReport(kind, value) {
  await serial(async () => {
    const list = SF.decode((await store.get('pending')).pending, []).filter((p) => !(p.kind === kind && p.value === value));
    list.push({ kind, value, action: 'add', dueAt: Date.now() + HOLD_MS });
    await store.set({ pending: SF.encode(list.slice(-MAX_PENDING)) });
  });
  scheduleHeldFlush(HOLD_MS);
}

// 自分で登録し直した語は、前に「間違った語」「もう知っている」にしていても、この端末でまた使う。
// （「もう知っている」の控えが残っていて、登録し直しても隠れなかった）。書き込む値を返す
async function unignore(value) {
  const { ignoredWords, knownWords } = await store.get(['ignoredWords', 'knownWords']);
  return {
    ignoredWords: SF.encode(SF.decode(ignoredWords, []).filter((w) => w !== value)),
    knownWords: SF.encode(SF.decode(knownWords, []).filter((w) => w.v !== value)),
  };
}

// 取り置き中の登録を取り消す（kind を渡せば、その種類で取り置き直す）。送信済みなら通常の取り消しを送る
async function changeHeld(raw, kind) {
  const value = SF.normalize(raw);
  let wasHeld = false;
  await serial(async () => {
    const s = await store.get(['pending', 'myWords']);
    const list = SF.decode(s.pending, []);
    const rest = list.filter((p) => !(p.value === value && p.action === 'add' && p.dueAt));
    wasHeld = rest.length !== list.length;
    const mine = SF.decode(s.myWords, []);
    const entry = mine.find((w) => w.v === value);
    const others = mine.filter((w) => w.v !== value);
    const extra = {};
    if (kind === 'spoiler' || kind === 'related') {
      others.push({ v: value, raw: entry ? entry.raw : String(raw).trim().slice(0, 100), kind, t: Date.now() });
      Object.assign(extra, await unignore(value));
    }
    await store.set(Object.assign({ pending: SF.encode(rest), myWords: SF.encode(others) }, extra));
  });
  if (!wasHeld) {
    // 8 秒を過ぎて送ったあと。ふつうの取り消しを送る
    await report('spoiler', value, 'retract');
    await report('related', value, 'retract');
    if (kind === 'spoiler' || kind === 'related') await report(kind, value, 'add');
  } else if (kind === 'spoiler' || kind === 'related') {
    await holdReport(kind, value);
  }
  return { ok: true, kind: kind || null };
}

// 1 日の送信上限（手元の分）。上限を超えたら手元にだけ登録する
async function takeDailyQuota() {
  return serial(async () => {
    const { daily } = await store.get('daily');
    const d = daily && daily.day === today() ? daily : { day: today(), count: 0 };
    if (d.count >= C.DAILY_LIMIT) return false;
    d.count += 1;
    await store.set({ daily: d });
    return true;
  });
}

// ---------- 語の登録・取り消し ----------

function validWord(raw) {
  const v = SF.normalize(raw);
  const len = [...v].length;
  if (len < SF.MIN_USER_WORD_LENGTH) return { error: 'too_short' };
  if (len > SF.MAX_WORD_LENGTH) return { error: 'too_long' };
  return { value: v };
}

async function addWord(raw, kind = 'spoiler', { hold = false } = {}) {
  if (kind !== 'spoiler' && kind !== 'related') return { ok: false, error: 'bad_kind' };
  const { value, error } = validWord(raw);
  if (error) return { ok: false, error };
  // 本人の環境ではすぐに隠れ始める（仕様 2.9 の 1）
  await serial(async () => {
    const { myWords } = await store.get('myWords');
    const list = SF.decode(myWords, []).filter((w) => !(w.v === value && w.kind === kind));
    // v は判定用（表記をそろえた形）、raw は一覧に出すための入力どおりの形
    list.push({ v: value, raw: String(raw).trim().slice(0, 100), kind, t: Date.now() });
    await store.set(Object.assign({ myWords: SF.encode(list) }, await unignore(value)));
  });
  if (!(await takeDailyQuota())) return { ok: true, local: true, error: 'rate_limited' };
  if (hold) {
    await holdReport(kind, value);
    return { ok: true, held: true, holdMs: HOLD_MS, word: String(raw).trim().slice(0, 100), kind };
  }
  const res = await report(kind, value, 'add');
  return { ok: true, reporters: res.reporters, published: res.published, queued: res.queued, error: res.error };
}

async function removeMyWord(raw, kind) {
  const value = SF.normalize(raw);
  let removed = [];
  await serial(async () => {
    const { myWords } = await store.get('myWords');
    const list = SF.decode(myWords, []);
    removed = list.filter((w) => w.v === value && (!kind || w.kind === kind));
    await store.set({ myWords: SF.encode(list.filter((w) => !removed.includes(w))) });
  });
  for (const w of removed) await report(w.kind, w.v, 'retract');
  return { ok: true, removed: removed.length };
}

async function clearMyWords() {
  const { myWords } = await store.get('myWords');
  const list = SF.decode(myWords, []);
  await store.set({ myWords: SF.encode([]) });
  for (const w of list) await report(w.kind, w.v, 'retract');
  return { ok: true, removed: list.length };
}

// 「間違った語」報告。手元ではすぐに無視し、サーバーには「間違い」票を送る
async function reportWrong(words) {
  const values = (words || []).map((w) => SF.normalize(w)).filter(Boolean);
  await serial(async () => {
    const { ignoredWords, myWords } = await store.get(['ignoredWords', 'myWords']);
    const ignored = new Set(SF.decode(ignoredWords, []));
    values.forEach((v) => ignored.add(v));
    const mine = SF.decode(myWords, []).filter((w) => !values.includes(w.v));
    await store.set({ ignoredWords: SF.encode([...ignored]), myWords: SF.encode(mine) });
  });
  await addMetrics({ reports: { wrongWord: 1 } });
  for (const v of values) {
    if (await takeDailyQuota()) {
      await report('spoiler', v, 'wrong');
      await report('related', v, 'wrong');
    }
  }
  return { ok: true };
}

// 「この語はもう知っている」。この端末でだけ使わないようにする。サーバーには送らない（仕様 2.16）
async function markKnown(words) {
  const values = (words || []).map((w) => SF.normalize(w)).filter(Boolean);
  await serial(async () => {
    const { knownWords } = await store.get('knownWords');
    const list = SF.decode(knownWords, []).filter((w) => !values.includes(w.v));
    for (const v of values) list.push({ v, t: Date.now() });
    await store.set({ knownWords: SF.encode(list) });
  });
  return { ok: true, count: values.length };
}

async function unmarkKnown(value) {
  await serial(async () => {
    const { knownWords } = await store.get('knownWords');
    const list = SF.decode(knownWords, []).filter((w) => (value === null ? false : w.v !== value));
    await store.set({ knownWords: SF.encode(list) });
  });
  return { ok: true };
}

// ---------- FF14 勢 ----------

async function setAuthor(handle, isFF14) {
  const h = String(handle || '').replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{1,15}$/.test(h)) return { ok: false, error: 'bad_handle' };
  await serial(async () => {
    const { manualAuthors } = await store.get('manualAuthors');
    const m = Object.assign({}, manualAuthors);
    if (isFF14 === null || isFF14 === undefined) delete m[h];
    else m[h] = !!isFF14;
    await store.set({ manualAuthors: m });
  });
  if (isFF14 === true || isFF14 === false) {
    if (await takeDailyQuota()) {
      const res = await report('author', h, isFF14 ? 'add' : 'wrong');
      return { ok: true, reporters: res.reporters };
    }
  }
  return { ok: true };
}

// 関連語つき投稿の回数（FF14 勢の自動判定用。仕様 5.3）
// FF14 の話題の投稿は、タイムラインを流すと次々に来る。1 件ごとに保存すると、そのたびに
// 開いている X のタブすべてに変更が届くので、数秒ぶんまとめて 1 回だけ保存する
const RELATED_FLUSH_MS = 3000;
const relatedBuffer = new Map(); // 投稿者 → 投稿 ID の集まり
let relatedTimer = null;
async function relatedPost(handle, id) {
  if (!handle || !id) return;
  if (!relatedBuffer.has(handle)) relatedBuffer.set(handle, new Set());
  relatedBuffer.get(handle).add(id);
  if (!relatedTimer) relatedTimer = setTimeout(flushRelated, RELATED_FLUSH_MS);
}
async function flushRelated() {
  relatedTimer = null;
  if (!relatedBuffer.size) return;
  const batch = [...relatedBuffer];
  relatedBuffer.clear();
  await serial(async () => {
    const { authorStats } = await store.get('authorStats');
    const s = Object.assign({}, authorStats);
    let changed = false;
    for (const [handle, ids] of batch) {
      let list = s[handle] || [];
      for (const id of ids) {
        if (list.includes(id) || list.length >= SF_AUTO_LIMIT) continue;
        list = list.concat(id);
        changed = true;
      }
      s[handle] = list;
    }
    if (changed) await store.set({ authorStats: capAuthorStats(s) });
  });
}
const SF_AUTO_LIMIT = 3;
// 長く使っても保存が増え続けないよう、数えている人の数に上限を置く（仕様 2.23）。
// 超えたら、まだ候補になっていない（3 件に届いていない）人から古い順に外す
const MAX_AUTHOR_STATS = 3000;
function capAuthorStats(s) {
  const keys = Object.keys(s);
  let over = keys.length - MAX_AUTHOR_STATS;
  if (over <= 0) return s;
  for (const k of keys) {
    if (over <= 0) break;
    if (s[k].length < SF_AUTO_LIMIT) {
      delete s[k];
      over--;
    }
  }
  for (const k of Object.keys(s)) {
    if (over <= 0) break;
    delete s[k];
    over--;
  }
  return s;
}

// ---------- 手動で隠す（「ネタバレが見えた」） ----------

// 手元ではすぐに隠し、サーバーには投稿の ID（数字だけ）を送る。別々の人がそろったら全員に配られる
// （そろう人数はサーバーの設定。最初は 2 人。2026-12-20 追加）。本文・URL・投稿者は送らない
async function hidePost(id) {
  let res = null;
  if (id) {
    await serial(async () => {
      const { manualHidden } = await store.get('manualHidden');
      const list = (Array.isArray(manualHidden) ? manualHidden : []).filter((x) => x !== id);
      list.push(id);
      await store.set({ manualHidden: list.slice(-MAX_MANUAL_HIDDEN) });
    });
    if (/^[0-9]{1,25}$/.test(String(id)) && (await takeDailyQuota())) res = await report('post', String(id), 'add');
  }
  await addMetrics({ reports: { leak: 1 } });
  return { ok: true, reporters: res && res.reporters, published: res && res.published, queued: res && res.queued };
}

// ---------- 計測 ----------

function emptyMetrics() {
  return {
    since: Date.now(),
    judged: 0,
    totalMs: 0,
    maxMs: 0,
    stages: { cache: 0, keyword: 0, author: 0, end: 0 },
    actions: { hide: 0, blurMedia: 0, show: 0 },
    reports: { leak: 0, overhide: 0, wrongWord: 0 },
  };
}

function mergeMetrics(base, delta) {
  for (const [k, v] of Object.entries(delta)) {
    if (typeof v === 'number') {
      base[k] = k === 'maxMs' ? Math.max(base[k] || 0, v) : (base[k] || 0) + v;
    } else if (v && typeof v === 'object') {
      base[k] = mergeMetrics(base[k] || {}, v);
    }
  }
  return base;
}

async function addMetrics(delta) {
  return serial(async () => {
    const { metrics } = await store.get('metrics');
    await store.set({ metrics: mergeMetrics(metrics || emptyMetrics(), delta) });
  });
}

// ユーザーが「匿名で送る」を選んだ場合だけ、1 日 1 回送る（仕様 5.5）
async function sendMetrics() {
  const { settings, metrics } = await store.get(['settings', 'metrics']);
  if (!settings || !settings.sendMetrics || !metrics) return;
  try {
    await api('/v1/metrics', { uid: await getUid(), metrics: Object.assign({ level: settings.level }, metrics) });
  } catch (e) {
    console.warn('[spoiler-umbrella] metrics failed', e);
  }
}

// ---------- 状態（ポップアップ用。語そのものは返さない） ----------

async function getStatus() {
  const s = await store.get(['shared', 'myWords', 'manualAuthors', 'metrics', 'settings', 'daily', 'pending', 'ignoredWords', 'manualHidden', 'remoteConfig', 'syncInfo', 'knownWords', 'readLater']);
  const config = SF.sanitizeConfig(s.remoteConfig && s.remoteConfig.body);
  const my = SF.decode(s.myWords, []);
  const initial = {
    spoiler: SF.decode(SF.INITIAL_LISTS.spoiler, []).length,
    related: SF.decode(SF.INITIAL_LISTS.related, []).length,
    authors: SF.decode(SF.INITIAL_LISTS.authors, []).length,
  };
  const manual = Object.values(s.manualAuthors || {});
  return {
    settings: s.settings,
    level: SF.effectiveLevel(s.settings, config),
    stop: SF.stopState(config),
    endDate: config.endDate,
    days: SF.dayInfo(config),
    review: SF.dueReview(config, s.settings),
    readLater: (s.readLater || []).length,
    shared: s.shared ? { version: s.shared.version, fetchedAt: s.syncInfo && s.syncInfo.checkedAt, counts: s.shared.counts } : null,
    initial,
    mine: {
      spoiler: my.filter((w) => w.kind === 'spoiler').length,
      related: my.filter((w) => w.kind === 'related').length,
      ff14: manual.filter((v) => v === true).length,
      notFF14: manual.filter((v) => v === false).length,
    },
    pending: SF.decode(s.pending, []).length,
    ignored: SF.decode(s.ignoredWords, []).length,
    known: SF.decode(s.knownWords, []).length,
    manualHidden: (Array.isArray(s.manualHidden) ? s.manualHidden.length : 0),
    dailyUsed: s.daily && s.daily.day === today() ? s.daily.count : 0,
    metrics: s.metrics || emptyMetrics(),
  };
}

// ---------- メッセージ ----------

// クリアしたら読むリスト（仕様 2.21）。隠した投稿の ID・投稿者・理由だけを手元に控える。新しい順に 300 件まで
const READ_LATER_MAX = 300;
async function addReadLater(items) {
  // 複数のタブから同時に来ても取りこぼさないよう、順に書く
  return serial(() => addReadLaterNow(items));
}
async function addReadLaterNow(items) {
  const { readLater } = await store.get('readLater');
  const list = readLater || [];
  const have = new Set(list.map((x) => x.id));
  const now = Date.now();
  for (const it of items || []) {
    if (!it || !/^\d{1,25}$/.test(String(it.id)) || !/^[A-Za-z0-9_]{1,15}$/.test(String(it.h)) || have.has(String(it.id))) continue;
    have.add(String(it.id));
    list.unshift({ id: String(it.id), h: String(it.h).toLowerCase(), r: String(it.r || ''), t: now });
  }
  await store.set({ readLater: list.slice(0, READ_LATER_MAX) });
  return { ok: true };
}

// ツールバーのアイコンには件数を出さない（以前の版が出した数字も消す）
chrome.action.setBadgeText({ text: '' }).catch(() => {});

const handlers = {
  readLater: (m) => addReadLater(m.items),
  listReadLater: async () => ({ items: (await store.get('readLater')).readLater || [] }),
  removeReadLater: async (m) => {
    const { readLater } = await store.get('readLater');
    const list = (readLater || []).filter((x) => (m.id ? x.id !== m.id : false));
    await store.set({ readLater: list });
    return { ok: true, count: list.length };
  },
  // 強さを見直す案内を閉じた（その節目までは二度と出さない）
  reviewSeen: async (m) => {
    const { settings } = await store.get('settings');
    await store.set({ settings: Object.assign({}, settings, { reviewSeen: m.day | 0 }) });
    return { ok: true };
  },
  // 初回の「守っています」通知の「強さを変える」から（content script は設定ページを直接開けない）
  openOptions: async () => {
    chrome.runtime.openOptionsPage();
    return { ok: true };
  },
  addWord: (m) => addWord(m.value, m.kind || 'spoiler'),
  removeMyWord: (m) => removeMyWord(m.value, m.kind),
  clearMyWords: () => clearMyWords(),
  reportWrong: (m) => reportWrong(m.words),
  setAuthor: (m) => setAuthor(m.handle, m.isFF14),
  hidePost: (m) => hidePost(m.id),
  reportOverhide: () => addMetrics({ reports: { overhide: 1 } }).then(() => ({ ok: true })),
  reportPostWrong: async (m) => {
    if (!/^[0-9]{1,25}$/.test(String(m.id || '')) || !(await takeDailyQuota())) return { ok: false };
    return report('post', String(m.id), 'wrong');
  },
  relatedPost: (m) => relatedPost(m.handle, m.id).then(() => ({ ok: true })),
  // content.js が 2 秒ぶんまとめて送る形
  relatedPosts: async (m) => {
    for (const it of (Array.isArray(m.items) ? m.items : []).slice(0, 500)) if (it) await relatedPost(it.handle, it.id);
    return { ok: true };
  },
  metrics: (m) => addMetrics(m.delta).then(() => ({ ok: true })),
  resetMetrics: () => store.set({ metrics: emptyMetrics() }).then(() => ({ ok: true })),
  syncNow: async () => {
    const syncResult = await sync();
    return Object.assign(await getStatus(), { syncResult });
  },
  check: () => check(),
  // 設定ページ用。自分が入力した語だけを返す（共有リストは返さない）。
  // 状態は配布リストに入っているかを手元で調べる（件数は出さない。仕様 2.16）
  listMyWords: async () => {
    const { myWords, shared } = await store.get(['myWords', 'shared']);
    const published = {
      spoiler: new Set(SF.decode(shared && shared.spoiler, [])),
      related: new Set(SF.decode(shared && shared.related, [])),
    };
    return {
      ok: true,
      words: SF.decode(myWords, []).map((w) => ({
        value: w.v,
        label: w.raw || w.v,
        kind: w.kind,
        t: w.t,
        published: !!(published[w.kind] && published[w.kind].has(w.v)),
      })),
    };
  },
  addWordHeld: (m) => addWord(m.value, m.kind || 'spoiler', { hold: true }),
  changeHeld: (m) => changeHeld(m.value, m.kind || null),
  markKnown: (m) => markKnown(m.words),
  unmarkKnown: (m) => unmarkKnown(m.value === undefined ? null : m.value),
  listKnown: async () => {
    const { knownWords } = await store.get('knownWords');
    return { ok: true, words: SF.decode(knownWords, []) };
  },
  listManualAuthors: async () => {
    const { manualAuthors } = await store.get('manualAuthors');
    return { ok: true, authors: manualAuthors || {} };
  },
  clearManualHidden: () => store.set({ manualHidden: [] }).then(() => ({ ok: true })),
  clearIgnored: () => store.set({ ignoredWords: SF.encode([]) }).then(() => ({ ok: true })),
  // この端末のデータをすべて消す（匿名 ID も作り直す）
  resetAll: async () => {
    const { settings } = await store.get('settings');
    await chrome.storage.local.clear();
    await store.set({ settings: Object.assign({ sendMetrics: false }, settings) });
    await getUid();
    sync();
    return { ok: true };
  },
  getStatus: () => getStatus(),
  // 以前の版が送っていた件数（ツールバーのアイコンに出すのはやめた）。届いても何もしない
  badge: () => ({ ok: true }),

};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = msg && handlers[msg.type];
  if (!h) return false;
  Promise.resolve(h(msg, sender))
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: String(e && e.message) }));
  return true;
});

// 外部登録サイトから（仕様 2.4 の 2）。許可したサイトからだけ受け付ける
const externalHandlers = {
  // つながっていることと、いまの守りの強さ（サイトの上の帯に出す）
  ping: async () => {
    const { settings, remoteConfig } = await store.get(['settings', 'remoteConfig']);
    const config = SF.sanitizeConfig(remoteConfig && remoteConfig.body);
    const stop = SF.stopState(config);
    return {
      ok: true,
      name: C.APP_NAME,
      version: chrome.runtime.getManifest().version,
      level: stop ? 0 : SF.effectiveLevel(settings, config),
      stopped: !!stop,
    };
  },
  addWords: async (m) => {
    const words = Array.isArray(m.words) ? m.words.slice(0, 100) : [];
    const results = [];
    for (const w of words) results.push(await addWord(w, m.kind === 'related' ? 'related' : 'spoiler'));
    return { ok: true, results };
  },
  // 自分が登録した語の一覧（本人が入力したものだけ。共有リストは返さない）。状態は配布中か確認待ちだけ
  listMyWords: () => handlers.listMyWords(),
  removeMyWord: (m) => removeMyWord(m.value, m.kind),
};

chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  const origin = sender.origin || (sender.url && new URL(sender.url).origin);
  if (!C.SITE_ORIGINS.includes(origin)) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  const h = msg && externalHandlers[msg.type];
  if (!h) {
    sendResponse({ ok: false, error: 'unknown' });
    return false;
  }
  Promise.resolve(h(msg))
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: String(e && e.message) }));
  return true;
});

// 右クリック「ネタバレに追加」
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'sf-add-spoiler' || !info.selectionText) return;
  const res = await addWord(info.selectionText, 'spoiler', { hold: true });
  if (tab && tab.id !== undefined) {
    chrome.tabs.sendMessage(tab.id, { type: 'added', result: res }).catch(() => {});
  }
});
