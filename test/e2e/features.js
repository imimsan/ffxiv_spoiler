// 仕様 2.16 の追加機能を本物の拡張機能で確かめる:
//   1 クリック登録と 8 秒の取り置き（関連語にする・取り消す）、5 秒だけ見る、もう知っている、検索候補、画像の説明文
// 使い方: (cd server && npm run dev) を動かしたまま `node test/e2e/features.js`
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const API = process.env.API || 'http://127.0.0.1:8787';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'devtoken';
const tag = Date.now().toString(36).slice(-4);
const W1 = 'とりおき語' + tag;
const W2 = 'とりけし語' + tag;

async function serverHas(value) {
  const res = await fetch(API + '/v1/admin/summary', { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } });
  const data = await res.json();
  return data.entries.filter((e) => e.value === value).map((e) => [e.kind, e.adds]);
}

async function select(page, articleIndex, word) {
  await page.evaluate(
    ([i, w]) => {
      const t = document.querySelectorAll('[data-testid="tweetText"]')[i];
      const node = t.firstChild;
      const start = node.textContent.indexOf(w);
      const r = document.createRange();
      r.setStart(node, start);
      r.setEnd(node, start + w.length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    },
    [articleIndex, word]
  );
  await page.dispatchEvent(`[data-testid="tweetText"] >> nth=${articleIndex}`, 'mouseup');
}

async function main() {
  const u = await launch({ api: API });
  u.setFixture({
    theme: 'light',
    tweets: [
      { id: '801', handle: 'clear_user', name: 'クリア勢', text: `${W1} と ${W2} の話` },
      { id: '802', handle: 'hikaru_tiamat', name: 'ひかる', text: '8.0 クリア…ヴァルドのところで泣いた' },
      { id: '803', handle: 'kumo_photo', name: 'くも', text: '写真です', media: '#ffb703, #fb8500', alt: 'ヴァルドとの決戦の場面' },
      { id: '804', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライス' },
    ],
  });
  try {
    await u.setLevel(1);
    await u.sync();
    // ヴァルドは手元の語として入れておく（架空の語）
    await u.sw.evaluate(async () => {
      const { myWords } = await chrome.storage.local.get('myWords');
      const list = SF.decode(myWords, []);
      list.push({ v: SF.normalize('ヴァルド'), raw: 'ヴァルド', kind: 'spoiler', t: Date.now() });
      await chrome.storage.local.set({ myWords: SF.encode(list) });
    });
    const p = await u.ctx.newPage();
    await p.goto('https://x.com/home');
    await p.waitForTimeout(800);
    const actions = () => p.$$eval('article', (as) => as.map((a) => a.dataset.sfAction));

    // 画像の説明文（alt）で隠れる
    let a = await actions();
    console.log('判定:', a);
    assert.deepEqual(a.slice(1), ['hide', 'hide', 'show']);

    // 1 クリック登録 → 関連語にする → 8 秒後に関連語として送られる
    await select(p, 0, W1);
    await p.click('.sf-sel-icon');
    await p.waitForSelector('.sf-toast');
    console.log('通知:', await p.textContent('.sf-toast'));
    let st = await u.storage();
    assert.ok(SF_decode(st.pending).some((x) => x.dueAt && x.kind === 'spoiler'));
    await p.click('.sf-toast button:has-text("関連語にする")');
    await p.waitForTimeout(300);
    console.log('通知:', await p.textContent('.sf-toast'));
    st = await u.storage();
    assert.deepEqual(SF_decode(st.myWords).filter((w) => w.raw === W1).map((w) => w.kind), ['related']);
    assert.deepEqual(await serverHas(normalizeLike(W1)), []);
    await p.waitForTimeout(9500);
    console.log('サーバー（関連語にした語）:', await serverHas(normalizeLike(W1)));
    assert.deepEqual(await serverHas(normalizeLike(W1)), [['related', 1]]);

    // 1 クリック登録 → 取り消す → サーバーには何も届かない
    await select(p, 0, W2);
    await p.click('.sf-sel-icon');
    await p.waitForSelector('.sf-toast button:has-text("取り消す")');
    await p.click('.sf-toast button:has-text("取り消す")');
    await p.waitForTimeout(9500);
    st = await u.storage();
    assert.equal(SF_decode(st.myWords).some((w) => w.raw === W2), false);
    console.log('サーバー（取り消した語）:', await serverHas(normalizeLike(W2)));
    assert.deepEqual(await serverHas(normalizeLike(W2)), []);

    // 5 秒だけ見る
    const second = 'article >> nth=1';
    await p.click(`${second} >> .sf-ph button:has-text("5 秒だけ見る")`);
    await p.waitForTimeout(300);
    assert.equal(await p.$eval(second, (x) => x.dataset.sfAction), 'show');
    console.log('見ている間:', await p.textContent(`${second} >> .sf-revealbar`));
    await p.waitForTimeout(5500);
    assert.equal(await p.$eval(second, (x) => x.dataset.sfAction), 'hide');
    console.log('5 秒後: 隠れた');

    // 表示する → 隠した語はもう知っている → 再読み込みしても隠れない
    await p.click(`${second} >> .sf-ph button:has-text("表示する")`);
    // 開いたあとの帯の理由は、作る側の呼び名（確定語）ではなく、何が起きたかを言う文（2026-12-20）
    assert.match(await p.textContent(`${second} >> .sf-revealbar`), /^ネタバレとして登録された語が入っていたため、隠していました/);
    await p.click(`${second} >> .sf-revealbar button:has-text("もう知っている")`);
    await p.waitForTimeout(500);
    st = await u.storage();
    console.log('もう知っている語の数:', SF_decode(st.knownWords).length);
    await p.reload();
    await p.waitForTimeout(800);
    a = await actions();
    console.log('再読み込み後:', a);
    assert.deepEqual(a.slice(1), ['show', 'show', 'show']);

    // 検索候補: 語を含む行だけ消える
    await u.sw.evaluate(async () => chrome.storage.local.set({ knownWords: SF.encode([]) }));
    await p.waitForTimeout(500);
    await p.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'typeaheadDropdown-1';
      box.setAttribute('role', 'listbox');
      for (const t of ['ヴァルド 考察', 'オムライス レシピ', '#ヴァルド']) {
        const o = document.createElement('div');
        o.setAttribute('role', 'option');
        o.textContent = t;
        box.appendChild(o);
      }
      document.body.appendChild(box);
    });
    await p.waitForTimeout(300);
    const sug = await p.$$eval('[role="option"]', (os) => os.map((o) => [o.textContent, getComputedStyle(o).display]));
    console.log('検索候補:', sug);
    assert.deepEqual(sug.map((x) => x[1]), ['none', 'block', 'none']);
    console.log('OK');
  } finally {
    await u.ctx.close();
  }
}

function SF_decode(b64) {
  if (!b64) return [];
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
}
function normalizeLike(s) {
  const SF = require('../load-shared.js');
  return SF.normalize(s);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
