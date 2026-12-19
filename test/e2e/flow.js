// 通しの確認: 手元の共有サーバー（wrangler dev）と、利用者 3 人分の Chromium で
//   A が X 上で文字を選んで登録 → B が登録サイトで同じ語を登録 → 2 人そろって配布 →
//   語を登録していない C の X でその語を含む投稿が隠れる
// を確かめる。
// 使い方: (cd server && npm run migrate:local && npm run dev) を動かしたまま `node test/e2e/flow.js`
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const API = process.env.API || 'http://127.0.0.1:8787';
const WORD = 'テスト用の秘密' + Date.now().toString(36).slice(-4);
const tweets = [
  { id: '901', handle: 'clear_user', name: 'クリア勢', text: `まさか${WORD}が…` },
  { id: '902', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライス' },
];

async function main() {
  const [a, b, c] = [await launch({ api: API }), await launch({ api: API }), await launch({ api: API })];
  for (const u of [a, b, c]) u.setFixture({ theme: 'light', tweets });
  try {
    // A: X 上で文字を選択して登録
    const pa = await a.ctx.newPage();
    await pa.goto('https://x.com/home');
    await pa.waitForTimeout(800);
    await pa.evaluate((w) => {
      const t = document.querySelector('[data-testid="tweetText"]');
      const node = t.firstChild;
      const start = node.textContent.indexOf(w);
      const r = document.createRange();
      r.setStart(node, start);
      r.setEnd(node, start + w.length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }, WORD);
    await pa.dispatchEvent('[data-testid="tweetText"] >> nth=0', 'mouseup');
    await pa.click('.sf-sel-icon');
    await pa.click('.sf-pop button');
    await pa.waitForSelector('.sf-toast');
    const toastA = await pa.textContent('.sf-toast');
    console.log('A:', toastA);
    assert.match(toastA, /報告: 1 件/);

    // B: 登録サイトでまとめて登録
    const pb = await b.ctx.newPage();
    await pb.goto('http://localhost:8788/');
    await pb.waitForSelector('#confirm:not(.hidden)');
    await pb.check('#cleared');
    await pb.click('#go');
    await pb.fill('#words', `${WORD}\nああ`);
    await pb.click('#submit');
    await pb.waitForSelector('#results li');
    const results = await pb.$$eval('#results li', (lis) => lis.map((l) => l.textContent));
    console.log('B:', results);
    assert.match(results[0], /報告 2 件・全員に配布中/);
    assert.match(results[1], /3 文字以上/);
    // 自分の登録の一覧に出る
    await pb.waitForFunction((w) => document.getElementById('mine').textContent.includes(w), WORD, { timeout: 5000 });

    // C: 何も登録していないが、配布リストを取得すると隠れる（レベル 1）
    await c.setLevel(1);
    await c.sync();
    const pc = await c.ctx.newPage();
    await pc.goto('https://x.com/home');
    await pc.waitForTimeout(800);
    const actions = await pc.$$eval('article', (as) => as.map((x) => [x.dataset.sfKey, x.dataset.sfAction, (x.querySelector('.sf-ph-reason') || {}).textContent]));
    console.log('C:', actions);
    assert.deepEqual(actions[0], ['901', 'hide', '理由: 確定語']);
    assert.equal(actions[1][1], 'show');
    // 画面に語そのものは出ていない（隠した投稿の中身も含めて表示されていない）
    const visible = await pc.evaluate(() => document.body.innerText);
    assert.ok(!visible.includes(WORD), '語が見えている');
    console.log('OK: 3 人での登録 → 配布 → 隠す の流れを確認しました');
  } finally {
    for (const u of [a, b, c]) await u.ctx.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
