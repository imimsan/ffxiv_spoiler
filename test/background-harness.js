// 背景（background.js）を、拡張機能の外（Node）で動かすための道具。
// chrome の機能・サーバー・時計はすべてまねたもので、本物のサーバーには何も送らない。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = path.join(__dirname, '../extension/src');
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const tick = () => new Promise((r) => setImmediate(r));

function area(data, onChange) {
  return {
    get: async (keys) => {
      const ks = keys == null ? Object.keys(data) : [].concat(keys);
      const out = {};
      for (const k of ks) if (k in data) out[k] = copy(data[k]);
      return out;
    },
    set: async (o) => {
      const changes = {};
      for (const [k, v] of Object.entries(o)) {
        changes[k] = { oldValue: copy(data[k]), newValue: copy(v) };
        data[k] = copy(v);
      }
      onChange(changes);
    },
    remove: async (keys) => {
      const changes = {};
      for (const k of [].concat(keys)) {
        if (k in data) changes[k] = { oldValue: copy(data[k]) };
        delete data[k];
      }
      onChange(changes);
    },
    clear: async () => {
      const changes = {};
      for (const k of Object.keys(data)) {
        changes[k] = { oldValue: copy(data[k]) };
        delete data[k];
      }
      onChange(changes);
    },
  };
}

// data: 保存されているもの / server(path, body): サーバーの答え（{ status, body } か、投げると「つながらない」）
// now: 始めの時刻
function open({ data = {}, session = {}, server = () => ({ status: 503, body: {} }), now = Date.parse('2026-12-22T03:00:00Z') } = {}) {
  let clock = now;
  const timers = new Map();
  let timerId = 0;
  const listeners = { changed: [], message: [], external: [], installed: [], startup: [], alarm: [], menu: [], permission: [] };
  const on = (k) => ({ addListener: (f) => listeners[k].push(f) });
  const calls = []; // サーバーへ送ったもの { path, body }
  const icons = []; // ツールバーの印を変えた記録
  const tabMessages = [];
  const alarms = new Map();
  const changed = (changes) => {
    if (Object.keys(changes).length) for (const f of listeners.changed) f(changes, 'local');
  };

  class FakeDate extends Date {
    constructor(...a) {
      if (a.length) super(...a);
      else super(clock);
    }
    static now() {
      return clock;
    }
  }

  const chrome = {
    storage: { local: area(data, changed), session: area(session, () => {}), onChanged: on('changed') },
    alarms: {
      get: async (name) => alarms.get(name),
      create: (name, o) => void alarms.set(name, Object.assign({ name }, o)),
      clear: async (name) => alarms.delete(name),
      onAlarm: on('alarm'),
    },
    action: {
      setIcon: async (o) => void icons.push(o),
      setTitle: async (o) => void icons.push(o),
      setBadgeText: async () => {},
    },
    contextMenus: { create: () => {}, removeAll: (f) => f && f(), onClicked: on('menu') },
    runtime: {
      onInstalled: on('installed'),
      onStartup: on('startup'),
      onMessage: on('message'),
      onMessageExternal: on('external'),
      getManifest: () => JSON.parse(fs.readFileSync(path.join(__dirname, '../extension/manifest.json'), 'utf8')),
      getURL: (p) => 'chrome-extension://test/' + p,
      openOptionsPage: () => {},
    },
    tabs: { create: () => {}, query: async () => [], sendMessage: async (id, m) => void tabMessages.push({ id, m }) },
    permissions: { onAdded: on('permission') },
    scripting: { insertCSS: async () => {}, executeScript: async () => {} },
  };

  const sandbox = {
    chrome,
    console: Object.assign({}, console, { warn: () => {} }),
    Date: FakeDate,
    setTimeout: (fn, ms) => {
      timers.set(++timerId, { at: clock + (ms || 0), fn });
      return timerId;
    },
    clearTimeout: (id) => void timers.delete(id),
    crypto: globalThis.crypto,
    TextEncoder,
    TextDecoder,
    btoa,
    atob,
    URL,
    AbortSignal: { timeout: () => undefined },
    fetch: async (url, o) => {
      const p = new URL(url).pathname;
      const body = o && o.body ? JSON.parse(o.body) : null;
      calls.push({ path: p, body });
      const r = await server(p, body);
      return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => copy(r.body) };
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  sandbox.importScripts = (...files) => {
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), sandbox, { filename: f });
  };
  vm.runInContext(fs.readFileSync(path.join(SRC, 'background.js'), 'utf8'), sandbox, { filename: 'background.js' });

  const h = {
    chrome,
    data,
    session,
    calls,
    icons,
    alarms,
    tabMessages,
    SF: sandbox.SF,
    listeners,
    reports: () => calls.filter((c) => c.path === '/v1/report').map((c) => c.body),
    // 画面や content script からのメッセージを送る
    send: (msg) =>
      new Promise((resolve) => {
        for (const f of listeners.message) if (f(msg, {}, resolve)) return;
        resolve(undefined);
      }),
    // ほかの画面（ポップアップ・設定）が保存したことにする
    write: async (o) => {
      await chrome.storage.local.set(o);
      for (let i = 0; i < 40; i++) await tick();
    },
    // 時計を進め、そのあいだに来るタイマーを順に動かす
    advance: async (ms) => {
      const end = clock + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        clock = Math.max(clock, due[1].at);
        due[1].fn();
        for (let i = 0; i < 20; i++) await tick();
      }
      clock = end;
      for (let i = 0; i < 20; i++) await tick();
    },
    alarm: async (name) => {
      for (const f of listeners.alarm) f({ name });
      for (let i = 0; i < 40; i++) await tick();
    },
    settle: async () => {
      for (let i = 0; i < 40; i++) await tick();
    },
    now: () => clock,
    // background.js の中の関数を直接呼ぶ（メッセージでは作りにくい重なりを試すとき）
    call: (name, ...args) => sandbox[name](...args),
  };
  return h;
}

module.exports = { open };
