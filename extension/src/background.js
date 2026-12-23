// バックグラウンド（Service Worker）。
// - 共有サーバーから配布リストを定期取得する（仕様 2.9 / 2.13）
// - 語・FF14 勢の登録をサーバーへ送る（語・種類・匿名 ID だけ。仕様 2.9）
// - 右クリックメニュー「ネタバレに追加」（仕様 2.4）
// - 外部登録サイトからのメッセージを受ける（externally_connectable。仕様 2.4）
// - 計測データをまとめる（仕様 2.12 / 5.5）
// storage.local への書き込みはここに集め、コンテンツスクリプトはメッセージで依頼する。
importScripts('shared/normalize.js', 'shared/obfuscate.js', 'shared/brand.js', 'shared/config.js', 'shared/remote-config.js', 'shared/shared-list.js', 'shared/common-words.js', 'data/everyday.js', 'data/initial-lists.js');

const SF = globalThis.SF;
const C = SF.CONFIG;
const MAX_MANUAL_HIDDEN = 3000;
const MAX_PENDING = 2000; // 登録ページで一度にたくさん書ける。上限（1 日 50 語）を超えた分は、日をまたいで少しずつ送る

// ---------- storage ヘルパー ----------

const store = {
  async get(keys) {
    return chrome.storage.local.get(keys);
  },
  async set(obj) {
    return chrome.storage.local.set(obj);
  },
  async remove(keys) {
    return chrome.storage.local.remove(keys);
  },
};

// 直列化して書き込みの取り合いを防ぐ
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// 匿名 ID。まだないときに続けて呼ばれても 2 つ作らないよう、作る処理は 1 つにまとめる
// （2 つできると、最初の報告だけ別の人のものとして数えられ、あとから取り消せなくなる）
let uidMaking = null;
async function getUid() {
  const { uid } = await store.get('uid');
  if (uid) return uid;
  if (!uidMaking) {
    uidMaking = (async () => {
      const again = (await store.get('uid')).uid;
      if (again) return again;
      const id = crypto.randomUUID();
      await store.set({ uid: id });
      return id;
    })().finally(() => (uidMaking = null));
  }
  return uidMaking;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// ---------- 初期化 ----------

chrome.runtime.onInstalled.addListener(async (details) => {
  // 初めて入れたときは、ようこそ画面でレベルを選んでもらう
  if (details && details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome/welcome.html') });
  }
  // 入れる前から開いていた X のタブにも、再読み込みなしで効かせる（仕様 2.20）。
  // 更新のときも差し込む。前の版は chrome.* が使えなくなっていて、新しい語も設定も届かないため（前の版は content.js の retire で止まる）
  if (details && (details.reason === 'install' || details.reason === 'update')) injectIntoOpenTabs();
  // レベルは自分で選ぶまで遠隔設定の初期レベルを使う（levelChosen が付くまで）
  const { settings } = await store.get('settings');
  if (!settings) {
    await store.set({ settings: { sendMetrics: false } });
  }
  await serial(tidyWords);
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

// 前の版は、「ウ゛」（2 文字）を「ヴ」にそろえずに控えていた。そのままだと同じ語と見分けられず、「この語は間違い」を押しても外れない。
// 控えている語を、いまのそろえ方に直す（そろえて同じになった語は 1 つにする）
async function tidyWords() {
  const patch = {};
  for (const [key, list] of Object.entries(await store.get(['myWords', 'ignoredWords', 'knownWords']))) {
    const words = new Map();
    for (const w of SF.decode(list, [])) {
      const v = SF.normalize(w.v || w);
      const id = `${w.kind || ''} ${v}`;
      if (v && !words.has(id)) words.set(id, w.v ? Object.assign({}, w, { v }) : v);
    }
    const next = SF.encode([...words.values()]);
    if (next !== list) patch[key] = next;
  }
  if (Object.keys(patch).length) await store.set(patch);
}

// manifest の content_scripts と同じものを、いま開いている X のタブに差し込む。
// 入れた直後（install）・更新のとき（update）・X を見る許可が戻ったとき。
// もう新しい版が動いているタブでは、content.js が二重に始めないようにする
async function injectIntoOpenTabs() {
  if (!chrome.scripting || !chrome.tabs) return;
  const cs = chrome.runtime.getManifest().content_scripts[0];
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: cs.matches });
  } catch (e) {
    return;
  }
  // 1 つずつ待たない: 省エネで凍結されたタブは、起きるまで返事をしない（順に待つと、うしろのタブに新しい版が届かない）
  await Promise.all(tabs.map(async (tab) => {
    if (tab.discarded || !tab.id) return;
    // もう動いているタブには、重ねて差し込まない
    if (await chrome.tabs.sendMessage(tab.id, { type: 'tabCount' }).catch(() => null)) return;
    try {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: cs.css });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: cs.js });
    } catch (e) {
      // 読み込み中やエラーページのタブは、次に開いたときに manifest の方で動く
    }
  }));
}

// X を見る許可が戻ったら（ポップアップの「X を見ることを許可する」）、開いている X のタブにすぐ効かせる
chrome.permissions.onAdded.addListener((p) => {
  if ((p.origins || []).length) injectIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(async () => {
  setupAlarms();
  // 語の配布が終わったあとの確認は 1 日 1 回だけ（ブラウザーを開き直すたびには行かない）
  const { syncInfo } = await store.get('syncInfo');
  if (syncInfo && Date.now() - syncInfo.checkedAt < 24 * 60 * 60 * 1000 && (await hasEnded())) return;
  sync();
});

async function currentConfig() {
  const { remoteConfig } = await store.get('remoteConfig');
  return SF.sanitizeConfig(remoteConfig && remoteConfig.body);
}

// 語の配布が終わったら（SF.ended）、登録も計測も送らない。終わったかどうかは遠隔設定の日付で決まるので、書き間違いや延長に
// 気づけるよう、更新の確認だけは 1 日に 1 回続ける。30 日たったら、それもやめる（site/privacy.html の約束）。
// 先行プレイより前の日付は、年などの書き間違い。直されたときに気づけるよう、同梱の終わりの日から数える
const LISTEN_AFTER_END_MS = 30 * 24 * 60 * 60 * 1000;
const isOver = (config) => {
  const mistaken = Date.parse(config.endDate) < SF.startTime(null);
  return SF.ended(mistaken ? null : config, Date.now() - LISTEN_AFTER_END_MS);
};
const hasEnded = async () => SF.ended(await currentConfig());

// X を開いていないときの同期間隔（遠隔設定）。X を表示している間はコンテンツスクリプトが確認を頼む
async function setupAlarms() {
  const config = await currentConfig();
  if (isOver(config)) {
    await Promise.all(['sync', 'metrics'].map((name) => chrome.alarms.clear(name)));
    return;
  }
  const a = await chrome.alarms.get('sync');
  const every = SF.ended(config) ? 24 * 60 : config.idleSyncMinutes;
  if (!a || a.periodInMinutes !== every) {
    chrome.alarms.create('sync', { periodInMinutes: every });
  }
  if (!(await chrome.alarms.get('metrics'))) chrome.alarms.create('metrics', { periodInMinutes: 24 * 60 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sync') sync();
  if (alarm.name === 'metrics') sendMetrics();
  if (alarm.name === 'turn') {
    showState();
    setupAlarms(); // 語の配布が終わる時刻にも来る
  }
});

// ---------- ツールバーの傘（ひらいた傘＝守っている、閉じた傘＝何も隠していない） ----------
// 閉じたままにしているのを忘れて X を見ると、ネタバレを踏む。ポップアップを開かなくても分かるようにする。
// 件数は出さない（以前の版が出した数字も消す）

const ICONS = (name) => Object.fromEntries([16, 32, 48].map((n) => [n, `/icons/${name}${n}.png`]));

async function showState() {
  const { settings, remoteConfig } = await store.get(['settings', 'remoteConfig']);
  const config = SF.sanitizeConfig(remoteConfig && remoteConfig.body);
  const now = Date.now(); // 状態と次の時刻は、同じ時刻で求める
  const state = SF.umbrellaState(settings, config, now);
  const say = {
    on: () => `守っています・${SF.levelName(SF.effectiveLevel(settings, config))}`,
    off: () => {
      const at = SF.reopenTime(settings, config);
      return at === null ? '傘を閉じています' : `傘を閉じています・${SF.timeText(at)}にひらきます`;
    },
    cleared: () => 'クリア済み',
    stopped: () => '停止中',
  }[state]();
  // 強さが自分から変わる時刻（閉じた傘がひらく・予約・提供の終わり）に、もう一度ここへ来る
  const turn = SF.nextTurn(settings, config, now);
  if (turn) chrome.alarms.create('turn', { when: turn });
  else chrome.alarms.clear('turn');
  await Promise.all([
    chrome.action.setIcon({ path: ICONS(state === 'on' ? 'icon' : 'icon-off') }),
    chrome.action.setTitle({ title: `${C.APP_NAME}（${say}）` }),
    chrome.action.setBadgeText({ text: '' }),
  ]).catch((e) => console.warn('[spoiler-umbrella] icon failed', e));
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.settings || changes.remoteConfig)) showState();
});
showState();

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

async function getJson(path, options) {
  const res = await fetch(C.API_BASE + path, Object.assign({ signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }, options));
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
  if (isOver(await currentConfig())) {
    await setupAlarms();
    return result;
  }
  const failed = (e) => {
    console.warn('[spoiler-umbrella] sync failed', e);
    return 'failed';
  };
  const v = await getJson('/v1/version').catch(failed);
  if (v !== 'failed') {
    if (v && Number.isFinite(v.list) && v.list > 0) {
      // 遠隔設定が先。緊急停止と提供の終わりは、一覧がこわれているときも必ず届くようにする
      const config = await pullConfig(v).catch(failed);
      const list = await pullList(v).catch(failed);
      result.changed = list === true;
      result.ok = config !== 'failed' && list !== 'failed';
      // 最終確認の時刻は別のキーに置く（判定に使うキーを毎回書き換えないため）
      if (result.ok) await store.set({ syncInfo: { checkedAt: Date.now() } });
    } else failed(new Error('bad_version'));
  }
  // たまった報告は、一覧を受け取ったあとで送る（1 件でも届かなければやめるので、待つのは長くても 10 秒）
  await flushPending().catch(failed);
  return result;
}

async function pullConfig(v) {
  const { remoteConfig } = await store.get('remoteConfig');
  if (v.config && (!remoteConfig || remoteConfig.version !== v.config)) {
    const data = await getJson(`/v1/config?v=${encodeURIComponent(v.config)}`);
    await store.set({ remoteConfig: { version: data.version, body: data.config } });
    await setupAlarms();
  } else if (!v.config && remoteConfig) {
    // サーバーの設定が消えたら同梱の初期値に戻す
    await store.remove('remoteConfig');
    await setupAlarms();
  }
}

// 配布リスト。新しい一覧を受け取ったら true。
// こわれた一覧が届いた版は控えておき、10 分は取り直さない（確認のたびに同じ一覧を受け取り続けないように）
const BAD_LIST_MS = 10 * 60 * 1000;
async function pullList(v) {
  const { shared } = await store.get('shared');
  // 急に減ったので前の一覧も足して使っているとき（intake）は、1 日たったら、版が同じでも取り直して外す
  const over = shared && shared.shrunkAt && Date.now() - shared.shrunkAt > SF.KEEP_VANISHED_MS;
  if (shared && shared.version === v.list && !over) {
    // 版が同じでも、期限の過ぎた取り置きは片付ける
    const kept = SF.decode(shared.kept, {});
    const left = SF.keepVanished([], [], kept, Date.now());
    if (Object.keys(left).length !== Object.keys(kept).length) await store.set({ shared: Object.assign({}, shared, { kept: SF.encode(left) }) });
    return false;
  }
  const { badList } = await chrome.storage.session.get('badList');
  if (badList && badList.v === v.list && Date.now() - badList.t < BAD_LIST_MS) throw new Error('bad_list');
  // 版番号つきの URL にして、古いキャッシュを使わない。こわれていた版は、ブラウザーの控え（1 日もつ）も使わずに取り直す
  const data = await getJson(`/v1/list?v=${encodeURIComponent(v.list)}`, badList ? { cache: 'reload' } : {});
  const next = intake(shared, data);
  if (!next) {
    await chrome.storage.session.set({ badList: { v: v.list, t: Date.now() } });
    throw new Error('bad_list');
  }
  if (badList) await chrome.storage.session.remove('badList');
  await store.set({ shared: next });
  return true;
}

// 届いた一覧を確かめて、保存する形にする。こわれていれば null（いまの一覧を使い続ける。shared-list.js）
function intake(shared, data) {
  // 初めて受け取るときは、同梱の一覧とくらべる（空の一覧が届いて、同梱の語まで使わなくなるのを防ぐ）
  const base = shared || SF.INITIAL_LISTS;
  const prev = {};
  for (const k of ['spoiler', 'related', 'authors', 'posts']) {
    const list = SF.decode(base[k], []);
    prev[k] = Array.isArray(list) ? list : [];
  }
  const next = SF.readSharedList(data, prev);
  if (!next) return null;
  const now = Date.now();
  // 運営の語が必ず入っているので、ネタバレ語が 1 つもない一覧は、サーバーの不調とみなして前の語のまま使う
  if (!next.spoiler.length) next.spoiler = prev.spoiler;
  // FF14の話題の語・FF14 勢・投稿の一覧が急に半分より減ったときは、1 日だけ前の一覧も足して使う
  const shrunkAt = shared && shared.shrunkAt;
  const odd = ['related', 'authors', 'posts'].some((k) => SF.listShrunk(prev[k], next[k]));
  const hold = odd && !(shrunkAt && now - shrunkAt > SF.KEEP_VANISHED_MS);
  const both = (k) => (hold ? [...new Set([...next[k], ...prev[k]])] : next[k]);
  // 運営が消した語（サーバーが dropped で知らせる）は、取り置かずにすぐ外す
  const dropped = SF.decode(data.dropped, []);
  return Object.assign(
    {
      version: next.version,
      spoiler: SF.encode(next.spoiler),
      related: SF.encode(both('related')),
      authors: SF.encode(both('authors')),
      posts: SF.encode(both('posts')), // 「ネタバレが見えた」が 2 人以上そろった投稿の ID（2026-12-20 追加）
      // 初めて受け取るときは取り置かない（同梱の語のうち、運営がもう消した語まで隠し続けないように）
      kept: SF.encode(SF.keepVanished(shared ? prev.spoiler : [], next.spoiler, SF.decode(shared && shared.kept, {}), now, Array.isArray(dropped) ? dropped : [])),
      counts: next.counts,
    },
    hold ? { shrunkAt: shrunkAt || now } : {}
  );
}

// X を表示している間の確認。短い間隔で何度も頼まれても、サーバーへは 25 秒に 1 回まで
const MIN_CHECK_MS = 25 * 1000;
async function check() {
  const config = await currentConfig();
  if (SF.ended(config)) return { ok: true, skipped: 'ended' };
  const { lastCheck } = await chrome.storage.session.get('lastCheck');
  // X の窓を選び直すたびにも頼まれるので、遠隔設定の間隔（checkSeconds）より短い間隔では行かない。5 秒はタイマーのずれの分
  const gap = Math.max(MIN_CHECK_MS, config.checkSeconds * 1000 - 5000);
  const ago = Date.now() - lastCheck; // 時計を戻すと負になる。そのときは待たせない
  if (lastCheck && ago >= 0 && ago < gap) return { ok: true, skipped: 'throttled' };
  await chrome.storage.session.set({ lastCheck: Date.now() });
  await sync();
  return { ok: true };
}

// サーバーの 1 日の上限（日付は UTC で変わる）に当たった報告を、送り直してよくなる時刻。
// みんなが同じ瞬間に送り直さないよう、日付が変わってから 30 分までのあいだに散らす
function nextDay() {
  const DAY = 24 * 60 * 60 * 1000;
  return (Math.floor(Date.now() / DAY) + 1) * DAY + Math.floor(Math.random() * 30 * 60 * 1000);
}

// ---------- 報告を送る ----------

// 報告（登録・間違い・取り消し）は、かならず控え（pending）に書いてから送り、答えが来たら外す。送っている途中でブラウザーが閉じても、
// つながらなくても、次の同期で送り直せる。同じもの（種類と中身）への報告は 1 件だけ控え、新しいほうで置き換える。
//   n: 控えの 1 件を見分ける番号（ないものは、以前の版が、送れなかったときに控えた）
//   sent: 送りはじめた（答えがなくても、届いているかもしれない）。または、前の票がサーバーにある
//   dueAt: この時刻まで送らない（登録直後の 8 秒・1 日の上限を超えて明日に回した分）
//   quota: 送れた日の、1 日の上限に数える
const target = (p) => `${p.kind}\u0000${p.value}`;
const readPending = async () => SF.decode((await store.get('pending')).pending, []);
const editPending = (fn) => serial(async () => store.set({ pending: SF.encode(capPending(fn(await readPending()))) }));
const unsent = (p) => p.n && !p.sent && p.action !== 'retract';

// 控えに入れて、その 1 件を返す。まだ送っていない票の取り消しなら、その票を外すだけで済むので、何も返さない
async function enqueue({ sent, ...item }) {
  let put = null;
  await editPending((list) => {
    const before = list.filter((p) => target(p) === target(item));
    const rest = list.filter((p) => !before.includes(p));
    if (before.length ? !before.every(unsent) : sent) item.sent = 1;
    else if (before.length && item.action === 'retract') return rest;
    put = Object.assign({ n: crypto.randomUUID() }, item);
    return rest.concat(put);
  });
  return put;
}

async function report(kind, value, action) {
  const ended = await hasEnded();
  // 語の配布が終わったあとは送らない。取り消しは、送れなかった票が控えに残らないよう、控えだけ直す
  if (ended && action !== 'retract') return { ok: false, error: 'ended' };
  const item = await enqueue({ kind, value, action });
  if (ended || !item) return { ok: true };
  return deliver(item);
}

// 自分から出す 1 票（登録・「間違い」）。1 日の上限（50 件）に数え、使い切っていたら、日付が変わってから自動で送る
// hold: 8 秒待ってから送る（その間は取り消せる。仕様 2.16） / defer: 控えるだけにして、控え（put）を返す（addWords）
// sent: 前にも送ってあるもののやり直し（送る前に取り消されたら、前の票を取り下げる）
const HOLD_MS = 8000;
let holdTimer = null;
async function vote(kind, value, action, { hold = false, defer = false, sent = false } = {}) {
  if (await hasEnded()) return { ok: false, error: 'ended' };
  const item = { kind, value, action, sent };
  if (!(await takeDailyQuota())) {
    await enqueue(Object.assign(item, { dueAt: nextDay(), quota: 1 }));
    return { ok: false, error: 'rate_limited', queued: true, later: true };
  }
  if (hold) {
    await enqueue(Object.assign(item, { dueAt: Date.now() + HOLD_MS }));
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => flushPending().catch(() => {}), HOLD_MS + 300);
    return { ok: true, held: true };
  }
  const put = await enqueue(item);
  return defer ? { put } : deliver(put);
}

// 控えの 1 件を送る。同じものへの前の報告が途中なら、その答えを待つ（登録と取り消しの順が、サーバーで入れ替わらないように）
const going = new Map();
function deliver(item) {
  const key = target(item);
  const turn = (going.get(key) || Promise.resolve()).then(() => post(item));
  const done = turn.catch(() => {}).then(() => going.get(key) === done && going.delete(key));
  going.set(key, done);
  return turn;
}
async function post({ n, kind, value, action, quota }) {
  const uid = await getUid();
  const before = await amend(n, { sent: 1 });
  if (!before) return { ok: true }; // 待っているあいだに、取り消された・置き換わった
  try {
    const res = await api('/v1/report', { uid, kind, value, action });
    if (quota) await takeDailyQuota();
    await amend(n, null);
    return res;
  } catch (e) {
    if (e.status === 429) {
      // 1 日の上限（サーバーは受け取っていない）。日付が変わってから送り直す
      await amend(n, { dueAt: nextDay(), sent: before.sent });
      return { ok: false, error: 'rate_limited', queued: true, later: true };
    }
    // つながらない・サーバーの不調。次の同期で送り直す
    if (!e.status || e.status >= 500) return { ok: false, error: 'offline', queued: true };
    await amend(n, null); // 送り直しても通らない
    return { ok: false, error: e.message };
  }
}
// 控えの 1 件を直す（null なら外す）。直す前の内容を返す。もう控えになければ null
const amend = (n, patch) =>
  serial(async () => {
    const list = await readPending();
    const at = list.findIndex((p) => p.n === n);
    if (at < 0) return null;
    const before = list[at];
    list.splice(at, 1, ...(patch ? [Object.assign({}, before, patch)] : []));
    await store.set({ pending: SF.encode(list) });
    return before;
  });

// 多すぎるときは、投稿と FF14 勢の報告から先に捨てる（語の登録は、送れるまで取っておく）
function capPending(list) {
  let over = list.length - MAX_PENDING;
  if (over <= 0) return list;
  const isWord = (p) => p.kind === 'spoiler' || p.kind === 'related';
  const kept = list.filter((p) => isWord(p) || --over < 0);
  return kept.slice(-MAX_PENDING);
}

// 続けて呼ばれても同じ報告を 2 度送らないよう、送る処理は 1 つにまとめ、送っている間に頼まれたら終わってからもう 1 回だけ回す
const FLUSH_MAX = 20;
let flushing = null;
let flushAgain = false;
function flushPending() {
  if (flushing) {
    flushAgain = true;
    return flushing;
  }
  flushing = (async () => {
    do {
      flushAgain = false;
      await flushOnce();
    } while (flushAgain);
  })().finally(() => (flushing = null));
  return flushing;
}

// 1 回に送るのは 20 件まで。1 件でも届かなければそこでやめる（サーバーが苦しいときに、たまった分をぶつけない。
// 答えないサーバーを 1 件ごとに 10 秒ずつ待たない）
async function flushOnce() {
  if (await hasEnded()) return;
  const now = Date.now();
  const ready = (p) => !(p.dueAt > now);
  const putOff = (which) => editPending((list) => list.map((p) => (ready(p) && which(p) ? Object.assign(p, { dueAt: nextDay() }) : p)));
  if ((await readPending()).some((p) => !p.n)) await editPending((list) => list.map((p) => (p.n ? p : Object.assign(p, { n: crypto.randomUUID(), sent: 1 }))));
  for (const item of (await readPending()).filter((p) => ready(p) && !going.has(target(p))).slice(0, FLUSH_MAX)) {
    // きのうの上限で送れなかった語は、送れた日の 1 件に数える（届かなかった分は数えない）
    if (item.quota && (await dailyLeft()) <= 0) {
      await putOff((p) => p.quota);
      continue;
    }
    const { error } = await deliver(item);
    if (error === 'rate_limited') return putOff(() => true);
    if (error === 'offline') return;
  }
}

// 自分で登録し直した語は、前に「間違った語」「もう知っている」にしていても、このパソコンでまた使う。
// （「もう知っている」の控えが残っていて、登録し直しても隠れなかった）。返すのは、書き込む値と、いま付いていた印（was）
async function unignore(value) {
  const { ignoredWords, knownWords } = await store.get(['ignoredWords', 'knownWords']);
  const ignored = SF.decode(ignoredWords, []);
  const known = SF.decode(knownWords, []);
  return {
    patch: {
      ignoredWords: SF.encode(ignored.filter((w) => w !== value)),
      knownWords: SF.encode(known.filter((w) => w.v !== value)),
    },
    was: Object.assign({}, ignored.includes(value) && { ignored: 1 }, known.some((w) => w.v === value) && { known: 1 }),
  };
}

// 登録をすぐ取り消した語に、登録する前の印（was）を付け直す。外してあった語が、また隠れるようにならないように。書き込む値を返す。
// あとで一覧から消したときは付け直さない（前に外したことは画面に出ていないので、知らないうちに隠れなくなる）
const markedBefore = (w) => (w && Date.now() - w.t < 60000 && w.was) || {};
async function reignore(words) {
  const had = (mark) => words.filter((w) => markedBefore(w)[mark]).map((w) => w.v);
  const known = had('known');
  const now = await store.get(['ignoredWords', 'knownWords']);
  return {
    ignoredWords: SF.encode([...new Set(SF.decode(now.ignoredWords, []).concat(had('ignored')))]),
    knownWords: SF.encode(SF.decode(now.knownWords, []).filter((w) => !known.includes(w.v)).concat(known.map((v) => ({ v, t: Date.now() })))),
  };
}

// 1 日の送信上限（手元の分）の残り
async function dailyLeft() {
  const { daily } = await store.get('daily');
  return C.DAILY_LIMIT - (daily && daily.day === today() ? daily.count : 0);
}
// 1 日の送信上限（手元の分）に数える。使い切っていたら false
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

// みんなに配ると、関係のない投稿まで一斉に隠れてしまう語か: ふだんの投稿にもよく出る言葉と、FF14の話題の語
// （話題の語は開発者の一覧にもう入っていて、画像だけを隠している。ネタバレ語にすると、話題の投稿がまるごと隠れる）
async function isCommon(value) {
  if (SF.isEveryday(value)) return true;
  const { shared } = await store.get('shared');
  const bare = SF.bareWord(value); // 「#FF14」は「FF14」と同じに当たる
  return listOf(shared, 'related').some((w) => w === value || SF.bareWord(w) === bare);
}
// みんなのリスト。まだ一度も受け取っていないときは、同梱の一覧
const listOf = (shared, kind) => SF.decode((shared && shared.version ? shared : SF.INITIAL_LISTS)[kind], []);

// share: ありふれた言葉でも、本人が「みんなにも登録する」を選んだ
async function addWord(raw, kind = 'spoiler', { hold = false, share = false, defer = false } = {}) {
  if (kind !== 'spoiler' && kind !== 'related') return { ok: false, error: 'bad_kind' };
  const { value, error } = validWord(raw);
  if (error) return { ok: false, error };
  const word = String(raw).trim().slice(0, 100);
  const saved = await store.get(['myWords', 'ignoredWords', 'knownWords']);
  const had = SF.decode(saved.myWords, []).find((w) => w.v === value && w.kind === kind);
  // もう登録してあって、いまも使っている語は、何も変えない（登録し直したつもりで「取り消す」を押すと、前からの登録が消えてしまう）
  const unused = SF.decode(saved.ignoredWords, []).includes(value) || SF.decode(saved.knownWords, []).some((w) => w.v === value);
  if (had && !unused && !(had.local && share)) {
    const alone = had.local && !(await hasEnded()) && (await isCommon(value)); // 「みんなにも登録する」は、あとからでも選べる
    return { ok: true, already: true, word, kind, ...(alone ? { common: true } : {}) };
  }
  // もうみんなに送ってある語か（前に「みんなにも登録する」を押した、など）。登録し直しても同じ扱いにする。
  // 「このパソコンだけ」に変えてしまうと、あとで取り消しても、サーバーに票が残る
  const sent = !!had && !had.local;
  // ありふれた言葉と、語の配布が終わったあとの登録は、このパソコンでだけ使う
  const common = !share && !sent && kind === 'spoiler' && (await isCommon(value));
  const local = common || (await hasEnded());
  // 本人の環境ではすぐに隠れ始める（仕様 2.9 の 1）
  await serial(async () => {
    const mine = SF.decode((await store.get('myWords')).myWords, []);
    const same = (w) => w.v === value && w.kind === kind;
    const list = mine.filter((w) => !same(w));
    const { patch, was } = await unignore(value);
    Object.assign(was, markedBefore(mine.find(same))); // 続けて 2 回登録しても、はじめの印を覚えておく
    // v は判定用（表記をそろえた形）、raw は一覧に出すための入力どおりの形
    // local は、みんなには送っていない語。was は、登録する前に付いていた印
    list.push(Object.assign({ v: value, raw: word, kind, t: Date.now() }, local && !sent ? { local: 1 } : {}, Object.keys(was).length ? { was } : {}));
    await store.set(Object.assign({ myWords: SF.encode(list) }, patch));
  });
  if (local) return { ok: true, local: true, word, kind, ...(common ? { common: true } : { error: 'ended' }) };
  // このパソコンではもう隠しているので、送れなくても ok
  const res = await vote(kind, value, 'add', { hold, defer, sent });
  // asked: ありふれた言葉。人数がそろっても、開発者が確かめるまで配らない（画面で、そう伝える）
  const asked = share && kind === 'spoiler' && (await isCommon(value));
  return Object.assign({}, res, { ok: true, word, kind }, res.held ? { holdMs: HOLD_MS } : {}, asked ? { asked } : {});
}

// 登録サイトから、まとめて登録する。まず全部をこのパソコンで使い始めてから、順に送る。1 件でもサーバーに届かなければ、
// 残りは控えたままにする（答えないサーバーを 1 語ごとに 10 秒ずつ待つと、100 語で 16 分かかる）
async function addWords(words, kind, share) {
  const results = [];
  for (const w of words) results.push(await addWord(w, kind, { defer: true, share }));
  let res = null;
  for (const r of results) {
    if (!r.put) continue;
    if (!res || res.error !== 'offline') res = await deliver(r.put);
    delete r.put;
    Object.assign(r, res, { ok: true });
  }
  return results;
}

async function removeMyWord(raw, kind) {
  const value = SF.normalize(raw);
  let removed = [];
  await serial(async () => {
    const { myWords } = await store.get('myWords');
    const list = SF.decode(myWords, []);
    removed = list.filter((w) => w.v === value && (!kind || w.kind === kind));
    await store.set(Object.assign({ myWords: SF.encode(list.filter((w) => !removed.includes(w))) }, await reignore(removed)));
  });
  for (const w of removed) if (!w.local) await report(w.kind, w.v, 'retract');
  return { ok: true, removed: removed.length };
}

// 「間違った語」報告。手元ではすぐに無視し、サーバーには「間違い」票を送る。
// 押し間違えたときに元へ戻せるよう、変えたものを語ごとに控えておく（undoWrong。ブラウザーを閉じるまで）
const cleanWords = (words) => [...new Set((words || []).map((w) => SF.normalize(w)).filter(Boolean))];
async function reportWrong(words) {
  const values = cleanWords(words);
  let mine = [];
  await serial(async () => {
    const { ignoredWords, myWords } = await store.get(['ignoredWords', 'myWords']);
    const ignored = SF.decode(ignoredWords, []);
    const all = SF.decode(myWords, []);
    mine = all.filter((w) => values.includes(w.v));
    // 前から外していた語は、取り消しても外したままにする
    const added = values.filter((v) => !ignored.includes(v));
    await store.set({ ignoredWords: SF.encode(ignored.concat(added)), myWords: SF.encode(all.filter((w) => !mine.includes(w))) });
    // 同じ語で隠れていた別の投稿で、もう一度押したとき（もう外してあって、何も変わらない）は、はじめに押したときの控えを残す
    const { wrongUndo = [] } = await chrome.storage.session.get('wrongUndo');
    const note = values.map((v) => {
      const now = { v, added: added.includes(v), mine: mine.filter((w) => w.v === v) };
      return (!now.added && !now.mine.length && wrongUndo.find((u) => u.v === v)) || now;
    });
    await chrome.storage.session.set({ wrongUndo: wrongUndo.filter((u) => !values.includes(u.v)).concat(note) });
  });
  await addMetrics({ reports: { wrongWord: 1 } });
  // 票を入れるのはネタバレ語だけ。FF14の話題の語は運営のリストだけなので、票を送っても何も変わらない
  for (const v of values) await vote('spoiler', v, 'wrong', { sent: mine.some((w) => w.v === v && isShared(w)) });
  return { ok: true };
}
const isShared = (w) => w.kind === 'spoiler' && !w.local; // 自分で登録して、みんなにも送った語

// 「間違った語」の報告を取り消す（words は、報告したときの語）。自分で登録していた語は、登録も票も元に戻す
async function undoWrong(words) {
  const values = cleanWords(words);
  let undo = [];
  let own = [];
  await serial(async () => {
    const { wrongUndo = [] } = await chrome.storage.session.get('wrongUndo');
    undo = wrongUndo.filter((u) => values.includes(u.v));
    if (!undo.length) return;
    await chrome.storage.session.set({ wrongUndo: wrongUndo.filter((u) => !undo.includes(u)) });
    const { ignoredWords, myWords } = await store.get(['ignoredWords', 'myWords']);
    const mine = undo.flatMap((u) => u.mine);
    const back = (w) => mine.some((m) => m.v === w.v && m.kind === w.kind);
    const list = SF.decode(myWords, []).filter((w) => !back(w)).concat(mine);
    own = list.filter(isShared).map((w) => w.v); // 報告したあとで登録し直した語も、登録したままにする
    await store.set({
      ignoredWords: SF.encode(SF.decode(ignoredWords, []).filter((v) => !undo.some((u) => u.v === v && u.added))),
      myWords: SF.encode(list),
    });
  });
  if (!undo.length) return { ok: false };
  await addMetrics({ reports: { wrongWord: -1 } });
  for (const u of undo) await report('spoiler', u.v, own.includes(u.v) ? 'add' : 'retract');
  return { ok: true };
}

// 「この語はもう知っている」。このパソコンでだけ使わないようにする。サーバーには送らない（仕様 2.16）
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

// value: 戻す語（いくつかまとめてもよい）。null ならすべて戻す
async function unmarkKnown(value) {
  const back = value === null ? null : new Set([].concat(value).map((v) => SF.normalize(v)));
  await serial(async () => {
    const { knownWords } = await store.get('knownWords');
    const list = SF.decode(knownWords, []).filter((w) => (back ? !back.has(w.v) : false));
    await store.set({ knownWords: SF.encode(list) });
  });
  return { ok: true };
}

// ---------- FF14 勢 ----------

const cleanHandle = (v) => {
  const h = String(v || '').trim().replace(/^@/, '').toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(h) ? h : null;
};
async function setAuthor(handle, isFF14) {
  const h = cleanHandle(handle);
  if (!h) return { ok: false, error: 'bad_handle' };
  let had = false;
  await serial(async () => {
    const { manualAuthors, trustedAuthors } = await store.get(['manualAuthors', 'trustedAuthors']);
    const m = Object.assign({}, manualAuthors);
    had = Object.hasOwn(m, h);
    if (isFF14 === null || isFF14 === undefined) delete m[h];
    else m[h] = !!isFF14;
    const patch = { manualAuthors: m };
    // FF14 勢に登録したら、「隠さない人」からは外す（1 人は、どちらか 1 つ）
    if (isFF14 === true && trustedAuthors && Object.hasOwn(trustedAuthors, h)) {
      patch.trustedAuthors = Object.assign({}, trustedAuthors);
      delete patch.trustedAuthors[h];
    }
    await store.set(patch);
  });
  if (isFF14 === true || isFF14 === false) {
    // 登録は、語と同じく 8 秒待ってから送る（すぐ取り消した人のアカウント ID を、サーバーに送らないように）
    await vote('author', h, isFF14 ? 'add' : 'wrong', { hold: isFF14, sent: had });
    return { ok: true };
  }
  if (had) {
    // 取り消したら、前に送った票も取り下げる（以前は手元だけ戻り、みんなのリストには票が残っていた）
    await report('author', h, 'retract');
  }
  return { ok: true };
}

// 「この人は隠さない」（自分だけ）。このパソコンに控えるだけで、サーバーには何も送らない。選んだ時刻も控える（judge.js の trustOf）
async function setTrusted(handle, on, undo) {
  const h = cleanHandle(handle);
  if (!h) return { ok: false, error: 'bad_handle' };
  let had = false;
  await serial(async () => {
    const { manualAuthors, trustedAuthors } = await store.get(['manualAuthors', 'trustedAuthors']);
    const t = Object.assign({}, trustedAuthors);
    const m = Object.assign({}, manualAuthors);
    if (on) t[h] = Date.now();
    else if (undo && undo.since > 0) t[h] = undo.since; // 選び直しの取り消し。前に選んだ日付へ戻す
    else delete t[h];
    // 隠さない人にしたら、自分でした「FF14 勢に登録」は終わり。隠すように戻したら、「FF14 をしていない人」の報告も終わり
    had = !undo && Object.hasOwn(m, h) && m[h] === !!on;
    if (had) delete m[h];
    await store.set({ trustedAuthors: t, manualAuthors: m });
  });
  if (had) await report('author', h, 'retract'); // 送ってあった票も取り下げる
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
  // 何件まで控えるかは、自動判定の回数（遠隔設定）に合わせる。
  // 以前は 3 件で固定だったので、遠隔設定で回数を増やすと、だれも自動判定に届かなくなっていた
  const need = (await currentConfig()).autoRelatedPosts;
  await serial(async () => {
    const { authorStats } = await store.get('authorStats');
    const s = Object.assign({}, authorStats);
    let changed = false;
    for (const [handle, ids] of batch) {
      let list = (Object.hasOwn(s, handle) && s[handle]) || [];
      for (const id of ids) {
        if (list.includes(id) || list.length >= need) continue;
        list = list.concat(id);
        changed = true;
      }
      s[handle] = list;
    }
    if (changed) await store.set({ authorStats: capAuthorStats(s, need) });
  });
}
// 長く使っても保存が増え続けないよう、数えている人の数に上限を置く（仕様 2.23）。
// 超えたら、まだ候補になっていない（自動判定の回数に届いていない）人から古い順に外す
const MAX_AUTHOR_STATS = 3000;
function capAuthorStats(s, need) {
  const keys = Object.keys(s);
  let over = keys.length - MAX_AUTHOR_STATS;
  if (over <= 0) return s;
  for (const k of keys) {
    if (over <= 0) break;
    if (s[k].length < need) {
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
// （そろう人数はサーバーの設定。最初は 2 人。2026-12-20 追加）。本文・URL・投稿者は送らない。
// 押しまちがいでほかの人の画面から消えないよう、語の登録と同じく 8 秒待ってから送る
async function hidePost(id) {
  if (id) {
    await serial(async () => {
      const { manualHidden } = await store.get('manualHidden');
      const list = (Array.isArray(manualHidden) ? manualHidden : []).filter((x) => x !== id);
      list.push(id);
      await store.set({ manualHidden: list.slice(-MAX_MANUAL_HIDDEN) });
    });
    if (/^[0-9]{1,25}$/.test(String(id))) await vote('post', String(id), 'add', { hold: true });
  }
  await addMetrics({ reports: { leak: 1 } });
  return { ok: true };
}

// 「ネタバレが見えた」を取り消す。手元で元に戻し、票も取り下げる（8 秒以内なら、まだ何も送っていない）
async function unhidePost(id) {
  let had = false;
  await serial(async () => {
    const { manualHidden } = await store.get('manualHidden');
    const list = Array.isArray(manualHidden) ? manualHidden : [];
    had = list.includes(id);
    if (had) await store.set({ manualHidden: list.filter((x) => x !== id) });
  });
  if (!had) return { ok: false };
  await addMetrics({ reports: { leak: -1 } });
  if (/^[0-9]{1,25}$/.test(String(id))) await report('post', String(id), 'retract');
  return { ok: true };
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

// X のタブから届いた分。ids は、はじいた（隠した・画像を覆った）投稿の ID。
// ポップアップの「これまでにはじいた投稿」は、X を読み込み直しても同じ投稿を二重に数えないように数える。
// 見た ID はブラウザーを閉じるまでメモリーに持つだけで、パソコンにもサーバーにも残さない
const MAX_HIT_IDS = 3000;
async function addTabMetrics({ ids, ...delta }) {
  return serial(async () => {
    const { metrics, hits = 0 } = await store.get(['metrics', 'hits']);
    const next = { metrics: mergeMetrics(metrics || emptyMetrics(), delta) };
    if (Array.isArray(ids) && ids.length) {
      const { hitIds = [] } = await chrome.storage.session.get('hitIds');
      const seen = new Set(hitIds);
      const before = seen.size;
      ids.forEach((id) => seen.add(id));
      next.hits = hits + seen.size - before;
      await chrome.storage.session.set({ hitIds: [...seen].slice(-MAX_HIT_IDS) });
    }
    await store.set(next);
  });
}

// ユーザーが「匿名で送る」を選んだ場合だけ、1 日 1 回送る（仕様 5.5）
async function sendMetrics() {
  const { settings, metrics } = await store.get(['settings', 'metrics']);
  const config = await currentConfig();
  if (!settings || !settings.sendMetrics || !metrics || SF.ended(config)) return;
  try {
    const level = SF.effectiveLevel(settings, config);
    await api('/v1/metrics', { uid: await getUid(), metrics: Object.assign({ level }, metrics) });
  } catch (e) {
    console.warn('[spoiler-umbrella] metrics failed', e);
  }
}

// ---------- 状態（ポップアップ用。語そのものは返さない） ----------

async function getStatus() {
  const s = await store.get(['shared', 'myWords', 'manualAuthors', 'metrics', 'settings', 'daily', 'pending', 'ignoredWords', 'manualHidden', 'remoteConfig', 'syncInfo', 'knownWords', 'readLater', 'readLaterOld', 'hits']);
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
    readLater: asList(s.readLater).length + asList(s.readLaterOld).length,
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
    hits: s.hits || 0,
  };
}

// ---------- メッセージ ----------

// クリアしたら読むリスト（仕様 2.21）。隠した投稿の ID・投稿者・理由だけを手元に控える。
// 語を配る 33 日のあいだ、ネタバレ語・断り書きで隠した投稿が 1 日 60 件あっても残る数にしてある
const READ_LATER_MAX = 2000;
// 保存が変わると、Chrome は前と後の中身を、開いている X のタブすべてに配る（2,000 件なら、1 回 8ms ほど X が止まる）。
// よく書き換える新しい分（readLater）は小さく保ち、たまったら古い分（readLaterOld）へまとめて移す
const READ_LATER_NEW = 200;
const asList = (v) => (Array.isArray(v) ? v : []);
async function readLaterLists() {
  const s = await store.get(['readLater', 'readLaterOld']);
  return [asList(s.readLater), asList(s.readLaterOld)];
}
async function addReadLater(items) {
  // 複数のタブから同時に来ても取りこぼさないよう、順に書く
  return serial(() => addReadLaterNow(items));
}
async function addReadLaterNow(items) {
  const [list, old] = await readLaterLists();
  const have = new Set(list.concat(old).map((x) => x.id));
  const now = Date.now();
  for (const it of items || []) {
    if (!it || !/^\d{1,25}$/.test(String(it.id)) || !/^[A-Za-z0-9_]{1,15}$/.test(String(it.h)) || have.has(String(it.id))) continue;
    have.add(String(it.id));
    list.unshift({ id: String(it.id), h: String(it.h).toLowerCase(), r: String(it.r || ''), t: now });
  }
  if (list.length <= READ_LATER_NEW) {
    await store.set({ readLater: list });
    return { ok: true };
  }
  const moved = list.splice(READ_LATER_NEW / 2).concat(old);
  // あふれたら、話題・人だけで隠した投稿の古いものから消す（クリアして読みたいのは、ネタバレ語・断り書き・報告で隠したもの）
  let over = READ_LATER_NEW + moved.length - READ_LATER_MAX;
  for (let i = moved.length - 1; i >= 0 && over > 0; i--) if (['related', 'author'].includes(moved[i].r)) over -= moved.splice(i, 1).length;
  if (over > 0) moved.length -= over;
  await store.set({ readLater: list, readLaterOld: moved });
  return { ok: true };
}

const put = (o) => serial(() => store.set(o)).then(() => ({ ok: true }));
const handlers = {
  readLater: (m) => addReadLater(m.items),
  listReadLater: async () => ({ items: (await readLaterLists()).flat() }),
  removeReadLater: (m) => serial(async () => {
    const keep = (x) => (m.id ? x.id !== m.id : false);
    const [readLater, readLaterOld] = (await readLaterLists()).map((l) => l.filter(keep));
    await store.set({ readLater, readLaterOld });
    return { ok: true, count: readLater.length + readLaterOld.length };
  }),
  // 強さを見直す案内を閉じた（その節目までは二度と出さない）
  reviewSeen: (m) => serial(async () => {
    const { settings } = await store.get('settings');
    await store.set({ settings: Object.assign({}, settings, { reviewSeen: m.day | 0 }) });
    return { ok: true };
  }),
  // 初回の「守っています」通知の「強さを変える」から（content script は設定ページを直接開けない）
  openOptions: async () => {
    chrome.runtime.openOptionsPage();
    return { ok: true };
  },
  addWord: (m) => addWord(m.value, m.kind || 'spoiler', { share: !!m.share }),
  removeMyWord: (m) => removeMyWord(m.value, m.kind),
  reportWrong: (m) => reportWrong(m.words),
  undoWrong: (m) => undoWrong(m.words),
  setAuthor: (m) => setAuthor(m.handle, m.isFF14),
  setTrusted: (m) => setTrusted(m.handle, m.on, m.undo),
  hidePost: (m) => hidePost(m.id),
  unhidePost: (m) => unhidePost(m.id),
  reportOverhide: () => addMetrics({ reports: { overhide: 1 } }).then(() => ({ ok: true })),
  reportPostWrong: async (m) => {
    if (!/^[0-9]{1,25}$/.test(String(m.id || ''))) return { ok: false };
    return vote('post', String(m.id), 'wrong');
  },
  // 「隠しすぎ（みんなに報告）」の取り消し
  undoPostWrong: async (m) => {
    if (!/^[0-9]{1,25}$/.test(String(m.id || ''))) return { ok: false };
    await addMetrics({ reports: { overhide: -1 } });
    return report('post', String(m.id), 'retract');
  },
  relatedPost: (m) => relatedPost(m.handle, m.id).then(() => ({ ok: true })),
  // content.js が 2 秒ぶんまとめて送る形
  relatedPosts: async (m) => {
    for (const it of (Array.isArray(m.items) ? m.items : []).slice(0, 500)) if (it) await relatedPost(it.handle, it.id);
    return { ok: true };
  },
  metrics: (m) => addTabMetrics(m.delta || {}).then(() => ({ ok: true })),
  resetMetrics: () => put({ metrics: emptyMetrics() }),
  syncNow: async () => {
    const syncResult = await sync();
    return Object.assign(await getStatus(), { syncResult });
  },
  check: () => check(),
  // 設定ページ用。自分が入力した語だけを返す（共有リストは返さない）。
  // 状態は配布リストに入っているかを手元で調べる（件数は出さない。仕様 2.16）
  listMyWords: async () => {
    const { myWords, shared, pending } = await store.get(['myWords', 'shared', 'pending']);
    const later = new Set(SF.decode(pending, []).filter((p) => p.action === 'add' && p.dueAt > Date.now() + HOLD_MS).map((p) => `${p.kind}\u0000${p.value}`));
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
        local: !!w.local, // みんなには送っていない（ありふれた言葉・配布が終わったあとの登録）
        later: later.has(`${w.kind}\u0000${w.v}`), // 1 日の上限を超えたので、明日から送る
      })),
    };
  },
  addWordHeld: (m) => addWord(m.value, m.kind || 'spoiler', { hold: true, share: !!m.share }),
  markKnown: (m) => markKnown(m.words),
  unmarkKnown: (m) => unmarkKnown(m.value === undefined ? null : m.value),
  listKnown: async () => {
    const { knownWords } = await store.get('knownWords');
    return { ok: true, words: SF.decode(knownWords, []) };
  },
  // 設定ページ用。listed は、隠さない人のうち、みんなのリストに FF14 勢として入っている人
  listManualAuthors: async () => {
    const { manualAuthors, trustedAuthors, shared } = await store.get(['manualAuthors', 'trustedAuthors', 'shared']);
    // 語の配布が終わったら、まちがいの報告は受け付けていないので、だれも listed にしない
    const all = new Set((await hasEnded()) ? [] : listOf(shared, 'authors'));
    const trusted = trustedAuthors || {};
    return { ok: true, authors: manualAuthors || {}, trusted, listed: Object.keys(trusted).filter((h) => all.has(h)) };
  },
  clearManualHidden: () => put({ manualHidden: [] }),
  clearIgnored: () => put({ ignoredWords: SF.encode([]) }),
  // このパソコンのデータをすべて消す（匿名 ID も作り直す）
  resetAll: async () => {
    // 途中の書き込みが、消したあとに古い内容を書き戻さないよう、順番待ちに入れて消す
    relatedBuffer.clear();
    // みんなのリストと遠隔設定は、この人のデータではないので残す（消すと、次につながるまで同梱の語しか隠せない）。
    // 版を古くしておき、つながったら取り直す
    await serial(async () => {
      const { settings, shared, remoteConfig } = await store.get(['settings', 'shared', 'remoteConfig']);
      await chrome.storage.local.clear();
      await chrome.storage.session.remove(['hitIds', 'wrongUndo', 'badList', 'lastCheck']);
      await store.set(
        Object.assign(
          { settings: Object.assign({ sendMetrics: false }, settings) },
          shared ? { shared: Object.assign({}, shared, { version: -1 }) } : {},
          remoteConfig ? { remoteConfig } : {}
        )
      );
    });
    await getUid();
    sync();
    return { ok: true };
  },
  getStatus: () => getStatus(),
  // 以前の版が送っていた件数（ツールバーのアイコンに出すのはやめた）。届いても何もしない
  badge: () => ({ ok: true }),

};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const h = msg && Object.hasOwn(handlers, msg.type) && handlers[msg.type];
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
    // 「みんなにも登録する」は、1 語ずつ選んだときだけ（まとめて渡された語には付けない）
    return { ok: true, results: await addWords(words, m.kind === 'related' ? 'related' : 'spoiler', m.share === true && words.length === 1) };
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
  const h = msg && Object.hasOwn(externalHandlers, msg.type) && externalHandlers[msg.type];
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
