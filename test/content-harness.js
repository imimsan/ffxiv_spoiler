// X 上の content.js を、検証用のページ（test/e2e/fixture.js）を開いた jsdom で動かすための道具。
// 本物の X には接続しない。背景（background.js）のうち content.js から呼ばれるものだけまねる。
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { page } = require('./e2e/fixture.js');

const SRC = path.join(__dirname, '../extension/src');
// 読み込む順番は manifest.json のとおり（足し忘れると、試験だけ古い組み合わせで動いてしまうため）
const SCRIPTS = JSON.parse(fs.readFileSync(path.join(SRC, '../manifest.json'), 'utf8')).content_scripts[0].js.map((f) => f.replace(/^src\//, ''));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const opened = [];
// 開いた窓をすべて閉じる（content.js の setInterval が残ってテストが終わらなくなるため）。各テストの後で呼ぶ
function closeAll() {
  while (opened.length) opened.pop().close();
}

// 開いた窓に、X の上で動くスクリプトを順に入れる。jsdom の w.eval では location が見えないので渡す。
// chrome も渡す（更新のあとの試験で、前の版と新しい版が別々の chrome を持つように）
function run(w) {
  for (const f of SCRIPTS) w.eval(`(function (location, document, chrome) {\n${fs.readFileSync(path.join(SRC, f), 'utf8')}\n})(window.location, window.document, window.chrome);`);
}

// 投稿をたくさん並べる（FF14 の話題が多いタイムラインを想定）
function tweets(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 3;
    out.push({
      id: String(1000 + i),
      handle: `user_${i % 12}`,
      name: `ユーザー${i}`,
      text: kind === 0 ? `ヴァルドのところで泣いた ${i}` : kind === 1 ? `新ジョブ楽しい #FF14 ${i}` : `今日のお昼 ${i}`,
      media: i % 4 === 0 ? '#3a6ea5, #c0d6df' : undefined,
    });
  }
  return out;
}

// posts: 並べる投稿を自分で決めるとき（省くと n 件の見本）。html・url: ページごと自分で決めるとき
// saved: 保存されているものを差し替える・足す。get: 保存の読み出しをまねる（読めないときの試験用。real は本来の読み出し）
// incognito: シークレットウィンドウのまね。hidden: 裏で開いたタブのまね（投稿は、見るまで判定されない）
async function open({ n = 60, settings = { level: 3, levelChosen: true }, posts, saved, get, html, url = 'https://x.com/home', incognito = false, hidden = false } = {}) {
  const SF = require('./load-shared.js');
  const dom = new JSDOM(html || page({ theme: 'dark', tweets: posts || tweets(n) }), { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  if (hidden) hideTab({ w }, true);
  const data = {
    settings,
    myWords: SF.encode([{ v: 'ヴァルド', kind: 'spoiler' }]),
    authorStats: {},
    ...saved,
  };
  const listeners = [];
  const counts = { messages: {}, storageWrites: 0 };
  const set = async (o) => {
    const changes = {};
    for (const [k, v] of Object.entries(o)) {
      changes[k] = { oldValue: data[k], newValue: v };
      data[k] = v;
    }
    counts.storageWrites += 1;
    setTimeout(() => listeners.forEach((f) => f(changes, 'local')), 0);
  };
  // 背景（background.js）のうち、content.js から呼ばれて保存が変わるものだけまねる
  const background = {
    relatedPosts: async (m) => {
      for (const it of m.items) await background.relatedPost(it);
      return { ok: true };
    },
    relatedPost: async (m) => {
      const s = Object.assign({}, data.authorStats);
      const ids = s[m.handle] || [];
      if (ids.includes(m.id) || ids.length >= 3) return { ok: true };
      s[m.handle] = ids.concat(m.id);
      await set({ authorStats: s });
      return { ok: true };
    },
  };
  const real = async (keys) => {
    const ks = keys == null ? Object.keys(data) : [].concat(keys);
    const out = {};
    for (const k of ks) if (k in data) out[k] = data[k];
    return out;
  };
  w.chrome = {
    extension: { inIncognitoContext: incognito },
    storage: {
      local: { get: get ? (keys) => get(keys, real) : real, set },
      onChanged: { addListener: (f) => listeners.push(f) },
    },
    runtime: {
      id: 'test', // 拡張機能が生きている印（更新のあとの古いスクリプトでは消える）
      sendMessage: (msg) => {
        counts.messages[msg.type] = (counts.messages[msg.type] || 0) + 1;
        return Promise.resolve(background[msg.type] ? background[msg.type](msg) : { ok: true });
      },
      onMessage: { addListener: () => {} },
    },
  };
  w.Element.prototype.scrollIntoView = () => {}; // jsdom にはない（「5 秒だけ見る」の帯を画面に入れるのに使う）
  // jsdom の窓には TextEncoder / TextDecoder がない（語の一覧を開くのに使う）
  w.TextEncoder = TextEncoder;
  w.TextDecoder = TextDecoder;
  const inject = () => run(w);
  inject();
  // 判定（extract）を呼んだ回数を数える
  const calls = { extract: 0 };
  const orig = w.SF.extract;
  w.SF.extract = (...a) => {
    calls.extract += 1;
    return orig(...a);
  };
  const h = { w, data, set, calls, counts, inject, close: () => w.close() };
  opened.push(h);
  // 最初の判定が終わるまで待つ（最長 20 秒）。jsdom では本物の Chrome よりずっと時間がかかり、混んだ機械では決まった時間の待ちでは足りない
  for (let t = 0; !hidden && t < 400 && w.document.querySelector('article:not([data-sf-done]):not(article article)'); t++) await sleep(50);
  return h;
}

// タブを裏にする・戻す。本物と同じで、裏にあるあいだは requestAnimationFrame を呼ばず、戻ったときに呼ぶ
function hideTab(h, hidden) {
  const { w } = h;
  const { document } = w;
  if (!w.heldFrames) {
    w.heldFrames = [];
    w.drawFrame = w.requestAnimationFrame.bind(w);
    w.requestAnimationFrame = (f) => (document.hidden ? w.heldFrames.push(f) : w.drawFrame(f));
  }
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  document.dispatchEvent(new w.Event('visibilitychange'));
  if (!hidden) for (const f of w.heldFrames.splice(0)) w.drawFrame(f);
}

module.exports = { open, run, sleep, closeAll, hideTab };
