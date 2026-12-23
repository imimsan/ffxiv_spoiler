// 使い方ガイド（site/guide.html）の画面写真を作る: node test/e2e/guide-shots.js
// 本物の拡張機能を、X をまねたページで動かして撮る。語・人の名前はすべて架空（ネタバレ語の例は「ヴァルド」）。
// 拡張機能の見た目を変えたら、これを実行して写真を撮り直す。
process.env.TZ = 'Asia/Tokyo'; // 海外のサーバーで撮っても、日付が日本とずれないように
const fs = require('node:fs');
const path = require('node:path');
const { launch, serveSite } = require('./harness.js');
const A = require('./art.js');

const OUT = path.join(__dirname, '../../site/guide');
const SITE = 'http://localhost:8788';
const TWEETS = [
  { id: '201', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライスにしました。卵がうまく巻けた🍳' },
  { id: '202', handle: 'sora_mog', name: 'そら', text: 'クリアした！ヴァルドのところで泣いた', time: '5分' },
  { id: '203', handle: 'hikaru_tiamat', name: 'ひかる@Tiamat', text: '今日のスクショ', media: '#3a6ea5, #c0d6df' },
  { id: '204', handle: 'kumo_photo', name: 'くも@写真', text: '朝の空がきれいだった', media: '#86a8dc, #cdd3ec 42%, #f5dccf 72%, #ffcf9e', art: ' ' },
  { id: '205', handle: 'gil_choja', name: 'ギル長者', text: '新ジョブ楽しい！ #FF14' },
  { id: '206', handle: 'yasashii_hito', name: 'やさしい人', text: '今夜の感想まとめ #ネタバレ注意' },
];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const h = await launch({ dpr: 2 }); // 写真は 2 倍の細かさで撮り、ページでは半分の大きさで見せる
  const save = (page, name, opts = {}) => page.screenshot({ path: path.join(OUT, name), type: 'jpeg', quality: 82, ...opts });
  const newPage = async (w, ht) => {
    const p = await h.ctx.newPage();
    await p.setViewportSize({ width: w, height: ht });
    return p;
  };
  // 文字はサイトの書体にそろえる（撮るパソコンに入っている書体で見た目が変わらないように）。
  // 検証用ページの絵文字のボタンの行は、本物の X と見た目が違うので写さない
  const openX = async (w, ht) => {
    const p = await newPage(w, ht);
    await p.goto('https://x.com/home');
    await p.addStyleTag({
      content: `${A.FONTS}*{font-family:"Inter","Zen",sans-serif!important}
      .actions,.head-btns .hb:first-child{display:none!important}article{padding-block:14px!important}
      [data-testid="tweetTextarea_0"]{outline:none!important;border:0!important;font-size:20px!important;padding:14px 16px!important}`,
    });
    return p;
  };
  try {
    // ネタバレ語の例として架空の語を登録しておく
    const boot = await h.ctx.newPage();
    await boot.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
    await boot.evaluate(() => chrome.runtime.sendMessage({ type: 'addWord', value: 'ヴァルド', kind: 'spoiler' }));
    await boot.close();
    await h.setLevel(3);
    h.setFixture({ theme: 'light', tweets: TWEETS, extras: true });

    // 1. ピン留めの案内（ようこそ画面の 3 コマ）
    const wel = await newPage(900, 900);
    await wel.goto(`chrome-extension://${h.extId}/src/welcome/welcome.html`);
    await wel.click('#next');
    await wel.click('#next');
    await wel.waitForTimeout(300);
    // ガイドでは枠付きで見せるので、文字が枠の端に付かないよう、絵のまわりに余白を足して撮る
    await wel.locator('.pin-steps').evaluate((e) => { e.style.padding = '16px 18px'; });
    await save(wel.locator('.pin-steps'), 'pin.jpg');
    await wel.close();

    // 2. ポップアップ（数は、しばらく使った人の画面にする）
    await h.sw.evaluate(() => chrome.storage.local.set({ hits: 128 }));
    const pop = await newPage(380, 600);
    await pop.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
    await pop.waitForTimeout(600);
    await save(pop, 'popup.jpg', { fullPage: true });

    // 3. 隠れた投稿と画像（レベル 3）
    const x = await openX(1100, 1300);
    await x.waitForTimeout(2000);
    const main = await x.locator('main').boundingBox();
    const first = await x.locator('article').first().boundingBox();
    await save(x, 'timeline.jpg', { clip: { x: main.x, y: first.y, width: main.width, height: 760 } });

    // 4. 投稿の傘のマーク → メニュー
    const target = x.locator('article', { hasText: 'オムライス' });
    await target.hover();
    await target.locator('.sf-menu-btn').click();
    await x.waitForSelector('.sf-menu');
    await x.waitForTimeout(200);
    const post = await target.boundingBox();
    const menu = await x.locator('.sf-menu').boundingBox();
    const top = Math.min(post.y, menu.y) - 10;
    // メニューは投稿の列より右へはみ出すので、メニューの右端まで入れる（以前は列の幅で切っていて、文字が右端で切れていた）
    const left = Math.min(main.x, menu.x - 10);
    const right = Math.max(main.x + main.width, menu.x + menu.width + 16);
    await save(x, 'menu.jpg', { clip: { x: left, y: top, width: right - left, height: Math.max(post.y + post.height, menu.y + menu.height) - top + 10 } });
    await x.keyboard.press('Escape');
    await x.click('.head');

    await x.close();

    // 5. 書くときの注意
    const xc = await openX(1100, 1300);
    await xc.waitForTimeout(1500);
    await xc.click('[data-testid="tweetTextarea_0"]');
    await xc.keyboard.type('クリアした！ヴァルドのところで泣いた');
    await xc.waitForSelector('.sf-compose');
    await xc.waitForTimeout(300);
    const box = await xc.locator('[data-testid="tweetTextarea_0"]').boundingBox();
    const note = await xc.locator('.sf-compose').boundingBox();
    await save(xc, 'compose.jpg', { clip: { x: main.x, y: box.y - 4, width: main.width, height: note.y + note.height - box.y + 18 } });
    await xc.close();

    // 6. X で文字を選んで登録（クリア済み・オフ）
    await h.setLevel(0);
    const xs = await openX(1100, 900);
    await xs.waitForTimeout(1500);
    await xs.evaluate(() => {
      const t = [...document.querySelectorAll('[data-testid="tweetText"]')].find((n) => n.textContent.includes('ヴァルド'));
      const node = t.firstChild;
      const i = node.textContent.indexOf('ヴァルド');
      const r = document.createRange();
      r.setStart(node, i);
      r.setEnd(node, i + 4);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      t.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await xs.waitForSelector('.sf-sel-icon');
    await xs.waitForTimeout(300);
    const icon = await xs.locator('.sf-sel-icon').boundingBox();
    const m2 = await xs.locator('main').boundingBox();
    await save(xs, 'select.jpg', { clip: { x: m2.x, y: Math.max(0, icon.y - 70), width: m2.width, height: 200 } });
    await xs.close();

    // 7. ポップアップ（「ストーリーをクリアした」を選んだあと）。この画面は始まる前には出ないので、発売から 6 日目の設定で撮る
    await h.sw.evaluate(async () => {
      const at = (days) => new Date(Date.now() + days * 864e5).toISOString();
      const { settings } = await chrome.storage.local.get('settings');
      const readLater = Array.from({ length: 24 }, (_, i) => ({ id: String(300 + i), h: 'yasashii_hito', r: 'care', t: Date.now() }));
      await chrome.storage.local.set({
        remoteConfig: { version: 1, body: { earlyAccessDate: at(-9), releaseDate: at(-5), endDate: at(23) } },
        readLater,
        settings: { ...settings, level: 0, clearedAt: Date.now(), offUntil: null },
      });
    });
    const pop2 = await newPage(380, 600);
    await pop2.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
    await pop2.waitForTimeout(600);
    await save(pop2, 'popup-off.jpg', { fullPage: true });
    await pop2.close();
    await h.sw.evaluate(() => chrome.storage.local.remove('remoteConfig'));

    // 8. 設定ページの「自分が登録したネタバレ語」
    const opt = await newPage(1000, 900);
    await opt.goto(`chrome-extension://${h.extId}/src/options/options.html`);
    await opt.waitForTimeout(600);
    await save(opt.locator('#sec-words'), 'options-words.jpg');
    await save(opt.locator('#sec-extra'), 'options-extra.jpg');
    await opt.close();

    // 9. 登録ページ
    const reg = await newPage(1200, 900);
    await reg.goto(`${SITE}/register.html`);
    await reg.waitForSelector('#st-confirm:not(.hidden)');
    await reg.check('#cleared');
    await reg.click('#go');
    await reg.fill('#words', '新しいキャラクターの名前\nボスの名前');
    await reg.waitForTimeout(300);
    await save(reg.locator('.reg-card'), 'register.jpg');
    await reg.close();
    // guide.html の <img> の width・height を、写真の半分の大きさに合わせる
    let html = fs.readFileSync(path.join(OUT, '../guide.html'), 'utf8');
    for (const f of fs.readdirSync(OUT)) {
      const b = fs.readFileSync(path.join(OUT, f));
      let i = 2;
      while (i < b.length) {
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xc2) {
          const hgt = b.readUInt16BE(i + 5);
          const wid = b.readUInt16BE(i + 7);
          const re = new RegExp(`(src="guide/${f.replace('.', '\\.')}" )width="\\d+" height="\\d+"`, 'g');
          html = html.replace(re, `$1width="${Math.round(wid / 2)}" height="${Math.round(hgt / 2)}"`);
          break;
        }
        i += 2 + len;
      }
    }
    fs.writeFileSync(path.join(OUT, '../guide.html'), html);
    console.log('site/guide に書き出しました');
  } finally {
    await h.ctx.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
