// 通しの確認: 手元の共有サーバー（wrangler dev）と、利用者 3 人分の Chromium で
//   A が X 上で文字を選んで登録 → B が登録サイトで同じ語を登録 → 2 人そろって配布 →
//   語を登録していない C の X でその語を含む投稿が隠れる
// を確かめる。
// さらに、C が X を開いたままでも、手で更新せずに 1 分ほどで新しい語・遠隔設定（緊急停止）が届くことを確かめる（仕様 2.15）。
// 使い方: (cd server && npm run migrate:local && npm run dev) を動かしたまま `node test/e2e/flow.js`
// 遠隔設定の確認には server/.dev.vars の ADMIN_TOKEN が要る（既定は devtoken）
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const API = process.env.API || 'http://127.0.0.1:8787';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'devtoken';

async function adminConfig(config) {
  const res = await fetch(API + '/v1/admin/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ADMIN_TOKEN}` },
    body: JSON.stringify({ config }),
  });
  assert.equal(res.status, 200, await res.text());
}

async function waitFor(page, fn, arg, label, timeoutMs = 100000) {
  const t0 = Date.now();
  await page.waitForFunction(fn, arg, { timeout: timeoutMs, polling: 1000 });
  const sec = ((Date.now() - t0) / 1000).toFixed(0);
  console.log(`  ${label}: ${sec} 秒で反映`);
}
const WORD = 'テスト用の秘密' + Date.now().toString(36).slice(-4);
const tweets = [
  { id: '901', handle: 'clear_user', name: 'クリア勢', text: `まさか${WORD}が…` },
  { id: '902', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライス' },
];

async function main() {
  const [a, b, c] = [await launch({ api: API }), await launch({ api: API }), await launch({ api: API })];
  for (const u of [a, b, c]) u.setFixture({ theme: 'light', tweets });
  try {
    await adminConfig({ disabled: null, disabledMessage: null });
    // C: 先に X を開いておく（何も登録していない・レベル 1）
    await c.setLevel(1);
    const pc = await c.ctx.newPage();
    await pc.goto('https://x.com/home');
    await pc.waitForTimeout(800);
    assert.equal(await pc.evaluate(() => document.querySelector('article').dataset.sfAction), 'show');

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
    await pa.waitForSelector('.sf-toast');
    const toastA = await pa.textContent('.sf-toast .sf-msg');
    console.log('A:', toastA);
    assert.match(toastA, /ネタバレの語に追加しました/);
    // 送信は 8 秒待ってから（その間は手元で取り消せる。仕様 2.16）
    await pa.waitForTimeout(9000);

    // B: 登録サイトでまとめて登録
    const pb = await b.ctx.newPage();
    await pb.goto('http://localhost:8788/register.html');
    await pb.waitForSelector('#st-confirm:not(.hidden)');
    await pb.check('#cleared');
    await pb.click('#go');
    await pb.fill('#words', `${WORD}\nああ`);
    // 短すぎる行は下見ではじき、送らない
    assert.match(await pb.textContent('#preview li.ng'), /3 文字以上/);
    assert.equal(await pb.textContent('#submit'), '1 語を登録する');
    await pb.click('#submit');
    await pb.waitForSelector('#results li');
    const results = await pb.$$eval('#results li', (lis) => lis.map((l) => l.textContent));
    console.log('B:', results);
    assert.equal(results.length, 1);
    assert.match(results[0], /報告 2 件・全員に配布中/);
    assert.equal(await pb.inputValue('#words'), 'ああ', 'はじいた行は入力欄に残る');
    // 自分の登録の一覧に出る
    await pb.waitForFunction((w) => document.getElementById('mine').textContent.includes(w), WORD, { timeout: 5000 });

    // C: 開いたままのページに、手で更新しなくても新しい語が届いて隠れる
    await waitFor(pc, () => document.querySelector('article').dataset.sfAction === 'hide', null, '新しい語');
    const actions = await pc.$$eval('article', (as) => as.map((x) => [x.dataset.sfKey, x.dataset.sfAction, (x.querySelector('.sf-ph-reason') || {}).textContent]));
    console.log('C:', actions);
    assert.deepEqual(actions[0], ['901', 'hide', '理由: ネタバレとして登録された語が入っています']);
    assert.equal(actions[1][1], 'show');
    // 画面に語そのものは出ていない（隠した投稿の中身も含めて表示されていない）
    const visible = await pc.evaluate(() => document.body.innerText);
    assert.ok(!visible.includes(WORD), '語が見えている');

    // 遠隔設定: 緊急停止が開いたままのページに届き、表示が出て、隠すのをやめる
    await adminConfig({ disabled: true, disabledMessage: '通しの確認中です' });
    await waitFor(pc, () => !!document.querySelector('.sf-stop'), null, '緊急停止');
    assert.match(await pc.textContent('.sf-stop'), /停止しています。.*通しの確認中です/);
    assert.equal(await pc.evaluate(() => document.querySelector('article').dataset.sfAction), 'show');
    await adminConfig({ disabled: null, disabledMessage: null });
    await waitFor(pc, () => document.querySelector('article').dataset.sfAction === 'hide' && !document.querySelector('.sf-stop'), null, '停止の解除');
    console.log('OK: 3 人での登録 → 配布 → 開いたままのページで隠れる、緊急停止と解除 を確認しました');
  } finally {
    for (const u of [a, b, c]) await u.ctx.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
