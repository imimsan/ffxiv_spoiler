// X 上の content.js が、自分で書き換えた DOM や自分の保存に反応して動き続けないか（重くならないか）を確かめる。
// 本物の X の代わりに検証用のページ（test/e2e/fixture.js）を jsdom で開き、content.js を読み込む。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { page } = require('./e2e/fixture.js');

const SRC = path.join(__dirname, '../extension/src');
const SCRIPTS = [
  'shared/normalize.js',
  'shared/obfuscate.js',
  'shared/brand.js',
  'shared/config.js',
  'shared/remote-config.js',
  'shared/judge.js',
  'data/initial-lists.js',
  'content/extract.js',
  'content/content.js',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const opened = [];
// 失敗しても jsdom の窓を閉じる（content.js の setInterval が残ってテストが終わらなくなるため）
test.afterEach(() => {
  while (opened.length) opened.pop().close();
});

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

async function open({ n = 60, settings = { level: 3, levelChosen: true } } = {}) {
  const SF = require('./load-shared.js');
  const dom = new JSDOM(page({ theme: 'dark', tweets: tweets(n) }), { url: 'https://x.com/home', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const data = {
    settings,
    myWords: SF.encode([{ v: 'ヴァルド', kind: 'spoiler' }]),
    authorStats: {},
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
    relatedPost: async (m) => {
      const s = Object.assign({}, data.authorStats);
      const ids = s[m.handle] || [];
      if (ids.includes(m.id) || ids.length >= 3) return { ok: true };
      s[m.handle] = ids.concat(m.id);
      await set({ authorStats: s });
      return { ok: true };
    },
  };
  w.chrome = {
    storage: {
      local: {
        get: async (keys) => {
          const ks = keys == null ? Object.keys(data) : [].concat(keys);
          const out = {};
          for (const k of ks) if (k in data) out[k] = data[k];
          return out;
        },
        set,
      },
      onChanged: { addListener: (f) => listeners.push(f) },
    },
    runtime: {
      sendMessage: (msg) => {
        counts.messages[msg.type] = (counts.messages[msg.type] || 0) + 1;
        return Promise.resolve(background[msg.type] ? background[msg.type](msg) : { ok: true });
      },
      onMessage: { addListener: () => {} },
    },
  };
  // jsdom の窓には TextEncoder / TextDecoder がない（語の一覧を開くのに使う）
  w.TextEncoder = TextEncoder;
  w.TextDecoder = TextDecoder;
  // jsdom の w.eval では location が見えないので渡す
  for (const f of SCRIPTS) w.eval(`(function (location, document) {\n${fs.readFileSync(path.join(SRC, f), 'utf8')}\n})(window.location, window.document);`);
  // 判定（extract）を呼んだ回数を数える
  const calls = { extract: 0 };
  const orig = w.SF.extract;
  w.SF.extract = (...a) => {
    calls.extract += 1;
    return orig(...a);
  };
  const h = { w, data, calls, counts, close: () => w.close() };
  opened.push(h);
  return h;
}

test('X 上: 読み込みが落ち着いたあとは、何もしなければ判定し直さない（自分の書き換えで動き続けない）', async () => {
  const h = await open();
  await sleep(1500); // 初回の判定と、FF14 勢の記録（authorStats の保存）が落ち着くまで
  const doc = h.w.document;
  assert.ok(doc.querySelectorAll('[data-sf-done]').length >= 60, '全部の投稿を判定している');
  assert.ok(doc.querySelectorAll('[data-sf-action="hide"]').length > 0, '確定語の投稿を隠している');
  const before = h.calls.extract;
  await sleep(1500);
  assert.equal(h.calls.extract - before, 0, `何もしていないのに ${h.calls.extract - before} 回判定した`);
  h.close();
});

test('X 上: 「FF14 勢」の記録が増えても、毎回すべての投稿を作り直さない', async () => {
  const h = await open();
  await sleep(1500);
  // 初回の判定 60 件と、記録の保存で読み込み直したぶんの合計が、投稿数の数倍に収まる
  assert.ok(h.counts.storageWrites >= 3, `記録を ${h.counts.storageWrites} 回保存した`);
  assert.ok(h.calls.extract <= 60 * 3, `判定を ${h.calls.extract} 回した（投稿 60 件）`);
  h.close();
});

test('X 上: 「5 秒だけ見る」の数字が変わっても、投稿を判定し直さない', async () => {
  const h = await open({ n: 6 });
  await sleep(800);
  const doc = h.w.document;
  const art = doc.querySelector('[data-sf-action="hide"]');
  assert.ok(art);
  const peekBtn = [...art.querySelectorAll('button')].find((b) => b.textContent === '5 秒だけ見る');
  assert.ok(peekBtn);
  peekBtn.click();
  await sleep(300);
  const bar = art.querySelector(':scope > .sf-revealbar');
  assert.ok(bar, '帯が出る');
  assert.equal(art.dataset.sfBar, '1', '帯がある印を付ける（CSS で折り返す）');
  const before = h.calls.extract;
  await sleep(1600); // 数字が 1〜2 回変わる
  assert.equal(h.calls.extract - before, 0, `数字が変わるたびに ${h.calls.extract - before} 回判定した`);
  h.close();
});
