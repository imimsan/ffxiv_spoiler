// Chrome ウェブストア用の画像を作る（docs/store/）。拡張機能の本物の画面を、サイトと同じ景色の上に置く
//   スクリーンショット 1280x800 ×5、小さいタイル 440x280、大きいタイル 1400x560
// 画面のデザインや言葉を変えたら作り直す: `node test/e2e/screens.js`
process.env.TZ = 'Asia/Tokyo'; // 海外のサーバーで作っても、日付が日本とずれないように
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('./harness.js');
const A = require('./art.js');

const OUT = process.env.OUT || path.join(__dirname, '../../docs/store');
const only = process.argv[2] ? process.argv[2].split(',') : null;

// 出てくる人・語はすべて架空（公式に見える名前も使わない）
const TWEETS = [
  { id: '1', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライスにしました。卵がうまく巻けた', time: '3分' },
  { id: '2', handle: 'sora_mog', name: 'そら', text: 'クリアした！ヴァルドのところで泣いた', time: '5分' },
  { id: '3', handle: 'hikaru_tiamat', name: 'ひかる@Tiamat', text: '今日のスクショ', media: '#3a6ea5, #c0d6df', art: ' ', time: '12分' },
  { id: '4', handle: 'kumo_photo', name: 'くも@写真', text: '朝の空がきれいだった', media: '#86a8dc, #cdd3ec 42%, #f5dccf 72%, #ffcf9e', art: ' ', time: '20分' },
  { id: '5', handle: 'pan_no_mimi', name: 'ぱんのみみ', text: '駅前のパン屋、今日から新作が出てる', time: '31分' },
];

const LIGHT = '#1b2340';
function frame({ scene, title, sub, body, copy = 'left', veil }) {
  const dark = scene === 'dark';
  const fg = dark ? '#fff' : { light: LIGHT, blue: '#12305e', pink: '#4a1f3d' }[scene];
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><style>${A.BASE}
  body{width:1280px;height:800px;position:relative;color:${fg};background:url(${A.SCENES[scene]}) 50% 72%/cover}
  .veil{position:absolute;inset:0;background:${veil || (dark ? 'linear-gradient(90deg,rgba(11,15,42,.6),rgba(11,15,42,.1) 60%)' : 'linear-gradient(90deg,rgba(255,255,255,.45),rgba(255,255,255,0) 60%)')}}
  .copy{position:absolute;${copy === 'left' ? 'left:64px;top:0;bottom:0;width:440px;display:flex;flex-direction:column;justify-content:center' : 'left:0;right:0;top:44px;text-align:center'}}
  h1{font-size:${copy === 'left' ? 54 : 50}px;line-height:1.32;font-weight:400;letter-spacing:.01em}h1 b{font-weight:700}
  .copy p{font-size:22px;line-height:1.7;margin-top:${copy === 'left' ? 26 : 10}px;font-weight:500;opacity:.92;word-break:auto-phrase;text-wrap:pretty}
  .by{position:absolute;left:64px;top:40px;display:flex;align-items:center;gap:10px;font-size:19px;font-weight:700}
  .glass{position:absolute;padding:14px;border-radius:30px;border:1px solid ${dark ? 'rgba(255,255,255,.32)' : 'rgba(255,255,255,.9)'};background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(255,255,255,.45)'};box-shadow:0 30px 70px ${dark ? 'rgba(4,6,22,.55)' : 'rgba(40,60,120,.28)'}}
  .glass img{display:block;border-radius:18px}
  </style>${dark ? A.rain(1280, 800, 90) : ''}<div class="veil"></div>
  ${copy === 'left' ? `<div class="by">${A.MARK(fg, 30)}ネタバレよけ傘</div>` : ''}
  <div class="copy"><h1>${title}</h1><p>${sub}</p></div>${body}`;
}
const glass = (img, w, style) => `<div class="glass" style="${style}"><img src="${img}" width="${w}"></div>`;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const h = await launch({ dpr: 2 });
  const canvas = await h.ctx.newPage();
  const want = (n) => !only || only.includes(n);
  const shot = async (page, opts = {}) => 'data:image/png;base64,' + (await page.screenshot(opts)).toString('base64');
  const render = async (file, html, size = { width: 1280, height: 800 }) => {
    await canvas.setViewportSize(size);
    await canvas.setContent(html);
    await canvas.evaluate(() => document.fonts.ready);
    await canvas.waitForTimeout(150);
    await canvas.screenshot({ path: path.join(OUT, file), scale: 'css' });
    console.log(file);
  };
  const palette = (name) =>
    h.sw.evaluate(async (v) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: Object.assign({}, settings, { palette: v }) });
    }, name);
  // 文字はサイトの書体にそろえる（作るパソコンに入っている書体で見た目が変わらないように）
  // 検証用ページの絵文字のボタンの行は、本物の X と見た目が違うので写さない
  const useFonts = (page) =>
    page.addStyleTag({
      content: `${A.FONTS}*{font-family:"Inter","Zen",sans-serif!important}
      .actions,.head-btns .hb:first-child{display:none!important}.photo{height:170px!important}article{padding-block:16px!important}
      [data-testid="tweetTextarea_0"]{outline:none!important;border:0!important;font-size:20px!important;min-height:64px!important;padding:14px 16px!important}`,
    });
  async function x(size = { width: 1280, height: 1000 }) {
    const p = await h.ctx.newPage();
    await p.setViewportSize(size);
    await p.goto('https://x.com/home');
    await useFonts(p);
    await p.waitForTimeout(1300);
    return p;
  }
  const column = async (p, y, height) => {
    const b = await p.locator('main').boundingBox();
    return { x: b.x, y, width: b.width, height };
  };

  const reg = await h.ctx.newPage();
  await reg.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
  await reg.evaluate(() => chrome.runtime.sendMessage({ type: 'addWord', value: 'ヴァルド', kind: 'spoiler' }));
  await reg.evaluate(() => chrome.storage.local.set({ seen: { welcomeToast: true } }).catch(() => {}));
  await reg.evaluate(() => chrome.storage.local.set({ hits: 128 })); // 入れたばかりの「2 件」ではなく、しばらく使った人の画面にする
  await reg.close();
  await h.setLevel(3);

  // 1. タイムライン（ダーク）
  if (want('1')) {
    h.setFixture({ theme: 'dark', tweets: TWEETS });
    await palette('dark');
    const p = await x();
    await p.evaluate(() => document.querySelectorAll('.sf-toast').forEach((e) => e.remove()));
    await render('1-timeline.png', frame({
      scene: 'dark', title: 'ネタバレの雨は、<br><b>傘の外</b>で。', sub: 'X のタイムラインで、8.0 のネタバレを含みそうな投稿だけをたたみます。',
      body: glass(await shot(p, { clip: await column(p, 57, 700) }), 610, 'right:56px;top:28px'),
    }));
    await p.close();
  }

  // 2. 強さと色（ポップアップ）
  if (want('2')) {
    const pops = {};
    for (const c of ['light', 'blue', 'dark', 'pink']) {
      await palette(c);
      const pop = await h.ctx.newPage();
      await pop.setViewportSize({ width: 380, height: 600 });
      await pop.goto(`chrome-extension://${h.extId}/src/popup/popup.html`);
      await pop.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);
      // 日数は、見る日によって古くなるので写さない
      await pop.addStyleTag({ content: '#days{visibility:hidden}' });
      await pop.waitForTimeout(350);
      pops[c] = await shot(pop);
      await pop.close();
    }
    const one = (c, x0, y) => `<div style="position:absolute;left:${x0}px;top:${y}px"><img src="${pops[c]}" width="290" style="display:block;border-radius:20px;box-shadow:0 24px 54px rgba(20,40,90,.32)"></div>`;
    await render('2-levels.png', frame({
      scene: 'blue', copy: 'top', title: '強さは <b>3 つ</b>。色は <b>4 つ</b>。', sub: '迷ったら「ふつう」のままで。傘を閉じても、時間がくれば自分でひらきます。',
      veil: 'linear-gradient(180deg,rgba(255,255,255,.5),rgba(255,255,255,0) 45%)',
      body: one('blue', 32, 226) + one('dark', 340, 266) + one('pink', 648, 226) + one('light', 956, 266),
    }));
  }

  // 3. 理由だけを出す
  if (want('3')) {
    h.setFixture({ theme: 'light', tweets: [TWEETS[1], TWEETS[2], TWEETS[4]] });
    await palette('blue');
    const p = await x();
    await p.evaluate(() => document.querySelectorAll('.sf-toast').forEach((e) => e.remove()));
    const last = await p.locator('article').nth(2).boundingBox();
    const top = await p.locator('article').nth(0).boundingBox();
    await render('3-reason.png', frame({
      scene: 'light', title: '語は見せず、<br><b>理由だけ</b>。', sub: '見たいときは「表示する」。<br>5 秒だけ、のぞくこともできます。',
      body: glass(await shot(p, { clip: await column(p, top.y, last.y - top.y) }), 640, `right:56px;top:${Math.round(400 - (((last.y - top.y) * 640) / 600 + 28) / 2)}px`),
    }));
    await p.close();
  }

  // 4. 文字を選んで登録（クリアした人の画面。フィルターはオフ）
  if (want('4')) {
    await h.setLevel(0);
    await palette('pink');
    h.setFixture({ theme: 'light', tweets: [TWEETS[0], { ...TWEETS[1], text: 'クリアした！ヴァルドのところで泣いた。しばらく動けなかった' }, TWEETS[4], TWEETS[3]] });
    const p = await x();
    await p.evaluate(() => {
      const t = document.querySelectorAll('[data-testid="tweetText"]')[1];
      const n = t.firstChild;
      const i = n.textContent.indexOf('ヴァルド');
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 4);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    await p.dispatchEvent('[data-testid="tweetText"] >> nth=1', 'mouseup');
    await p.waitForSelector('.sf-sel-icon');
    await p.waitForTimeout(300);
    await render('4-register.png', frame({
      scene: 'pink', title: 'クリアしたら、<br>語を選んで<br><b>ひと押し</b>。', sub: '同じ語を登録した人がそろうと、あとから遊ぶ人みんなの傘になります。',
      body: glass(await shot(p, { clip: await column(p, 57, 560) }), 640, 'right:56px;top:87px'),
    }));
    await p.close();
    await h.setLevel(3);
  }

  // 5. 書くときの注意
  if (want('5')) {
    await palette('blue');
    h.setFixture({ theme: 'light', extras: true, tweets: [TWEETS[0], TWEETS[4]] });
    const p = await x();
    await p.evaluate(() => document.querySelectorAll('.sf-toast').forEach((e) => e.remove()));
    await p.click('[data-testid="tweetTextarea_0"]');
    await p.keyboard.type('クリアした！ヴァルドのところで泣いた');
    await p.waitForSelector('.sf-compose');
    await p.waitForTimeout(300);
    const b = await p.locator('[data-testid="tweetTextarea_0"]').boundingBox();
    await render('5-compose.png', frame({
      scene: 'blue', title: 'うっかりを、<br>送る<b>前に</b>。', sub: 'ネタバレになりそうな語が入っていたら、入力欄の下でそっと知らせます。止めたり、書き換えたりはしません。',
      body: glass(await shot(p, { clip: await column(p, b.y, 372) }), 640, 'right:56px;top:172px'),
    }));
    await p.close();
  }

  // 小さいタイル 440x280 と、大きいタイル 1400x560（おすすめの枠に載るには、大きい方が要る）
  if (want('promo')) {
    await render('promo-440x280.png', `<!doctype html><meta charset="utf-8"><style>${A.BASE}
      body{width:440px;height:280px;position:relative;color:#fff;background:url(${A.SCENES.dark}) 50% 74%/cover}
      .veil{position:absolute;inset:0;background:linear-gradient(90deg,rgba(11,15,42,.6),rgba(11,15,42,.05))}
      h1{position:absolute;left:28px;bottom:24px;font-size:42px;font-weight:700;line-height:1.3;letter-spacing:.02em;white-space:nowrap;text-shadow:0 2px 14px rgba(11,15,42,.6)}
      .u{position:absolute;right:22px;top:16px}</style>${A.rain(440, 280, 34)}<div class="veil"></div><div class="u">${A.umbrella({ size: 214 })}</div><h1>ネタバレよけ傘</h1>`, { width: 440, height: 280 }); // 名前は 1 行で（2 行に割ると、小さく出たときに「ネタバレ」だけに見える）
    await render('marquee-1400x560.png', `<!doctype html><meta charset="utf-8"><style>${A.BASE}
      body{width:1400px;height:560px;position:relative;color:#fff;background:url(${A.SCENES.dark}) 50% 74%/cover}
      .veil{position:absolute;inset:0;background:linear-gradient(90deg,rgba(11,15,42,.66),rgba(11,15,42,.08) 70%)}
      .c{position:absolute;left:96px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center}
      h1{font-size:88px;font-weight:500;line-height:1.26}h1 b{font-weight:700}.c div{display:flex;align-items:center;gap:14px;font-size:28px;font-weight:700;margin-top:30px}
      .u{position:absolute;right:120px;top:52px}</style>${A.rain(1400, 560, 110)}<div class="veil"></div>
      <div class="u">${A.umbrella({ size: 500 })}${A.tile(-40, -20, -22)}${A.tile(430, 0, 28, 4, 0.9)}${A.tile(478, 290, 62, 5, 0.6)}</div>
      <div class="c"><h1>ネタバレの雨は、<br><b>傘の外</b>で。</h1><div>${A.MARK('#fff', 40)}ネタバレよけ傘</div></div>`, { width: 1400, height: 560 });
  }

  await h.ctx.close();
  console.log(OUT + ' に書き出しました');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
