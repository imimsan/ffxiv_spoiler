// Chrome ウェブストア用の画像を作る（docs/store/）。
//   スクリーンショット 1280x800 ×5、プロモーション タイル 440x280
// 名前が決まったら extension/src/shared/config.js を直してから作り直す: `node test/e2e/screens.js`
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('./harness.js');

const OUT = path.join(__dirname, '../../docs/store');
const ICON = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '../../extension/icons/icon128.png')).toString('base64');
const FONT = '-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif';

function frame({ title, sub, img, dark = false, imgWidth = 1020 }) {
  const bg = dark ? 'linear-gradient(160deg,#0b1b2b,#15202b)' : 'linear-gradient(160deg,#e8f5fe,#ffffff)';
  const fg = dark ? '#f7f9f9' : '#0f1419';
  return `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;width:1280px;height:800px;overflow:hidden;background:${bg};font-family:${FONT};color:${fg}}
  .cap{text-align:center;padding:34px 0 22px}.cap h1{font-size:40px;margin:0 0 8px}.cap p{font-size:20px;margin:0;opacity:.75}
  .shot{display:flex;justify-content:center}.shot img{width:${imgWidth}px;border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.25)}
  </style><div class="cap"><h1>${title}</h1><p>${sub}</p></div><div class="shot"><img src="${img}"></div>`;
}

async function shot(page, opts = {}) {
  return 'data:image/png;base64,' + (await page.screenshot(opts)).toString('base64');
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const h = await launch();
  const p = await h.ctx.newPage();
  const canvas = await h.ctx.newPage();
  await canvas.setViewportSize({ width: 1280, height: 800 });
  const render = async (file, html, size = { width: 1280, height: 800 }) => {
    await canvas.setViewportSize(size);
    await canvas.setContent(html);
    await canvas.waitForTimeout(200);
    await canvas.screenshot({ path: path.join(OUT, file) });
  };

  // 画像に本物の固有名詞を出さないよう、架空の語「ヴァルド」をネタバレ語として登録しておく
  const add = await h.ctx.newPage();
  await add.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
  await add.evaluate(() => chrome.runtime.sendMessage({ type: 'addWord', value: 'ヴァルド', kind: 'spoiler' }));
  await add.close();

  // 1. タイムライン（ダークブルー）
  h.setFixture({ theme: 'dim' });
  await p.setViewportSize({ width: 1280, height: 760 });
  await p.goto('https://x.com/home');
  await p.waitForTimeout(1200);
  await render('1-timeline.png', frame({
    title: 'ネタバレの可能性がある投稿を、見る前に隠す',
    sub: '判定が終わるまでぼかし、該当する投稿は折りたたみます。理由に語そのものは出しません。',
    img: await shot(p, { clip: { x: 200, y: 0, width: 880, height: 640 } }),
    dark: true,
    imgWidth: 880,
  }));

  // 2. ポップアップ（レベル）
  const pop = await h.ctx.newPage();
  await pop.setViewportSize({ width: 360, height: 600 });
  await pop.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
  await pop.waitForTimeout(500);
  await render('2-levels.png', frame({
    title: '守りの強さは 3 つから選ぶだけ',
    sub: 'ゆるめ・ふつう・がっちり。細かく 5 段階にもできます。大きな傘でオン・オフ（オフは 5 秒の取り消し猶予つき）。',
    img: await shot(pop, { fullPage: true }),
    imgWidth: 340,
  }));

  // 3. 文字を選択して登録
  h.setFixture({ theme: 'light' });
  await h.setLevel(0); // クリア済みの人の画面（フィルターはオフ）
  await p.bringToFront();
  await p.goto('https://x.com/home');
  await p.waitForTimeout(1000);
  await p.evaluate(() => {
    const t = document.querySelectorAll('[data-testid="tweetText"]')[1];
    const node = t.firstChild;
    const r = document.createRange();
    const i = node.textContent.indexOf('ヴァルド');
    r.setStart(node, i);
    r.setEnd(node, i + 4);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await p.dispatchEvent('[data-testid="tweetText"] >> nth=1', 'mouseup');
  await p.waitForSelector('.sf-sel-icon');
  await p.waitForTimeout(300);
  // 選んだ文字のすぐ上に出る「ネタバレに追加」ボタン（1 クリックで追加。仕様 2.16）
  const box = await p.locator('.sf-sel-icon').boundingBox();
  await render('3-register.png', frame({
    title: 'クリアした人が、文字を選ぶだけで登録',
    sub: '2 人が登録した語は、利用者全員に配られます。後から追う人を守れます。',
    img: await shot(p, { clip: { x: 200, y: Math.max(0, box.y - 260), width: 880, height: 600 } }),
    imgWidth: 880,
  }));

  await h.setLevel(3);
  // 4. 登録サイト
  const site = await h.ctx.newPage();
  await site.setViewportSize({ width: 900, height: 700 });
  await site.goto('http://localhost:8788/register.html');
  await site.waitForSelector('#st-confirm:not(.hidden)');
  await site.check('#cleared');
  await site.click('#go');
  await site.fill('#words', '新しいキャラクターの名前\nボスの名前');
  await site.addStyleTag({ content: 'html{scrollbar-width:none}' });
  await site.waitForTimeout(800); // 上の帯が夜の色から戻りきるまで待つ
  await render('4-site.png', frame({
    title: '登録ページでまとめて登録',
    sub: '「クリアした」の確認をしてから入力欄が出ます。URL を共有して協力を呼びかけられます。',
    img: await shot(site),
    imgWidth: 820,
  }));

  // 5. 書くときの注意（仕様 2.21）
  h.setFixture({ theme: 'light', extras: true });
  const w = await h.ctx.newPage();
  await w.setViewportSize({ width: 1280, height: 760 });
  await w.goto('https://x.com/home');
  await w.waitForTimeout(1500);
  await w.click('[data-testid="tweetTextarea_0"]');
  await w.keyboard.type('クリアした！ヴァルドのところで泣いた');
  await w.waitForSelector('.sf-compose');
  await w.waitForTimeout(300);
  const cb = await w.locator('[data-testid="tweetTextarea_0"]').boundingBox();
  await render('5-compose.png', frame({
    title: 'うっかり書いても、送る前に気づける',
    sub: 'ネタバレ語が入っていたら注意を出し、ボタンひとつで「#ネタバレ注意」を付けられます。',
    img: await shot(w, { clip: { x: 200, y: Math.max(0, cb.y - 80), width: 880, height: 610 } }),
    imgWidth: 880,
  }));

  // プロモーション タイル 440x280
  const appName = await pop.evaluate(() => globalThis.SF.CONFIG.APP_NAME);
  await render('promo-440x280.png', `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;width:440px;height:280px;overflow:hidden;font-family:${FONT};color:#fff;
      background:linear-gradient(150deg,#1d9bf0,#0b5c94);display:flex;flex-direction:column;justify-content:center;padding:0 34px;box-sizing:border-box}
    img{width:64px;height:64px;border-radius:14px;box-shadow:0 6px 18px rgba(0,0,0,.25)}
    h1{font-size:26px;margin:16px 0 6px}p{margin:0;font-size:15px;opacity:.9}
    </style><img src="${ICON}"><h1>${appName}</h1><p>X で FF14 8.0 のネタバレを見ずに済む</p>`, { width: 440, height: 280 });

  await h.ctx.close();
  console.log('docs/store に書き出しました');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
