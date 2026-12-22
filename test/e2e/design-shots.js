// 見た目の確認用の写真を撮る: node test/e2e/design-shots.js  → shots/ に出す（リポジトリには入れない）
// 本物の拡張機能を、X をまねたページと手元のサイトで動かして撮る。語・人の名前はすべて架空。
// デザインを変えたら、ここで撮った写真をデザインの絵と見比べる（GitHub では .github/workflows/shots.yml が撮って成果物に残す）。
const fs = require('node:fs');
const path = require('node:path');
const { launch } = require('./harness.js');

const OUT = path.join(__dirname, '../../shots');
const SITE = 'http://localhost:8788';
const TWEETS = [
  { id: '201', handle: 'neko_gohan', name: 'ねこごはん', text: '今日のお昼はオムライスにしました。卵がうまく巻けた🍳' },
  { id: '202', handle: 'sora_mog', name: 'そら', text: 'クリアした！ヴァルドのところで泣いた', time: '5分' },
  { id: '203', handle: 'hikaru_tiamat', name: 'ひかる@Tiamat', text: '今日のスクショ', media: '#3a6ea5, #c0d6df' },
  { id: '204', handle: 'kumo_photo', name: 'くも@写真', text: '朝の空がきれいだった', media: '#ffb703, #fb8500' },
];

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const h = await launch();
  const ext = (p) => `chrome-extension://${h.extId}/src/${p}`;
  const patch = (p) =>
    h.sw.evaluate(async (p) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: Object.assign({}, settings, p) });
    }, p);
  const open = async (w, ht, url) => {
    const p = await h.ctx.newPage();
    await p.setViewportSize({ width: w, height: ht });
    if (url) await p.goto(url);
    return p;
  };
  const shot = (p, name, opts = {}) => p.screenshot({ path: path.join(OUT, `${name}.png`), ...opts });
  const ready = (p) => p.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);
  // うまく撮れなかった 1 枚で全部を止めない
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      console.log(`× ${name}: ${String(e.message).split('\n')[0]}`);
    }
  };
  try {
    const boot = await open(380, 600, ext('popup/popup.html'));
    await boot.evaluate(() => chrome.runtime.sendMessage({ type: 'addWord', value: 'ヴァルド', kind: 'spoiler' }));
    await boot.close();
    await h.setLevel(3);

    // ---- ポップアップ（4 色。開いた行・細かく選ぶ・5 秒の数え・オフ） ----
    for (const pal of ['blue', 'dark', 'light', 'pink']) {
      await step(`popup ${pal}`, async () => {
        await patch({ palette: pal, level: 3, levelChosen: true });
        const pop = await open(380, 600, ext('popup/popup.html'));
        await ready(pop);
        await pop.waitForTimeout(500);
        await shot(pop, `popup-${pal}`);
        if (pal === 'blue' || pal === 'dark') {
          await pop.click('#add-box summary');
          await pop.waitForTimeout(200);
          await shot(pop, `popup-${pal}-add`);
          await pop.click('#stats-box summary');
          await pop.waitForTimeout(200);
          await shot(pop, `popup-${pal}-stats`);
          await pop.hover('.stat[aria-describedby="tip-authors"]');
          await shot(pop, `popup-${pal}-stats-tip`);
          await pop.mouse.move(0, 0);
          await pop.click('#stats-box summary');
          await pop.click('#fine summary');
          await pop.waitForTimeout(200);
          await shot(pop, `popup-${pal}-fine`);
          await pop.click('#fine summary');
          await pop.click('#add-box summary');
          await pop.fill('#add-word', 'テストの語');
          await pop.click('#add-go');
          await pop.waitForSelector('#toast:not(.hidden)');
          await shot(pop, `popup-${pal}-toast`);
          await pop.click('#toast-actions button');
          await pop.waitForTimeout(300);
          await pop.click('#add-box summary');
          await pop.click('#power');
          await pop.waitForSelector('#power.counting');
          await pop.waitForTimeout(1300);
          await shot(pop, `popup-${pal}-counting`);
          await pop.click('#power-cancel');
        }
        await pop.close();
      });
    }
    // 傘を閉じている間と、クリアしたあと（アーリーアクセスの日を過ぎたことにする）
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    for (const pal of ['blue', 'dark']) {
      for (const [name, extra, config] of [
        ['off', { offAt: Date.now(), offUntil: Date.now() + 52 * 60000, clearedAt: null }, null],
        ['cleared', { offAt: Date.now(), offUntil: null, clearedAt: Date.now() }, { earlyAccessDate: day(-13), releaseDate: day(-9), endDate: day(19) }],
      ]) {
        await step(`popup ${name} ${pal}`, async () => {
          await h.sw.evaluate(
            (c) => chrome.storage.local.set({ remoteConfig: { version: 'shots', body: c || {} }, readLater: [{ id: '206', h: 'yasashii_hito', r: 'care', t: Date.now() }] }),
            config
          );
          await patch({ palette: pal, level: 0, levelChosen: true, lastLevel: 3, ...extra });
          const pop = await open(380, 600, ext('popup/popup.html'));
          await ready(pop);
          await pop.waitForTimeout(500);
          await shot(pop, `popup-${pal}-${name}`);
          await pop.close();
        });
      }
    }
    await h.sw.evaluate(() => chrome.storage.local.remove('remoteConfig'));
    await patch({ palette: 'blue', level: 3, levelChosen: true, offAt: null, clearedAt: null });

    // ---- 設定（4 色・狭い幅）とようこそ ----
    for (const [pal, w] of [['blue', 1280], ['dark', 1280], ['light', 1280], ['pink', 1280], ['blue', 640], ['blue', 400], ['dark', 860]]) {
      await step(`options ${pal} ${w}`, async () => {
        await patch({ palette: pal });
        const opt = await open(w, 900, ext('options/options.html'));
        await ready(opt);
        await opt.waitForTimeout(500);
        await shot(opt, `options-${pal}-${w}`, { fullPage: true });
        await opt.close();
      });
    }
    // ようこそ: 4 色 × ふつうの幅、青は狭い幅も。3 画面とも撮り、2 画面目は見本を開いた所も撮る
    for (const [pal, w] of [['blue', 1000], ['dark', 1000], ['light', 1000], ['pink', 1000], ['blue', 740], ['blue', 420], ['dark', 740]]) {
      await step(`welcome ${pal} ${w}`, async () => {
        await patch({ palette: pal });
        const wel = await open(w, 900, ext('welcome/welcome.html'));
        const tag = w === 1000 ? pal : `${pal}-${w}`;
        await wel.waitForTimeout(500);
        await shot(wel, `welcome-${tag}-1`, { fullPage: true });
        await wel.click('#next');
        await wel.waitForTimeout(200);
        await shot(wel, `welcome-${tag}-2`, { fullPage: true });
        const show = wel.locator('#demo button:has-text("表示する")');
        if (await show.count()) {
          await show.click();
          await wel.waitForTimeout(200);
          await shot(wel, `welcome-${tag}-2-open`, { fullPage: true });
        }
        await wel.click('#next');
        await wel.waitForTimeout(200);
        await shot(wel, `welcome-${tag}-3`, { fullPage: true });
        await wel.close();
      });
    }

    // ---- X の上の表示（色 × X のテーマ） ----
    for (const [pal, theme] of [['dark', 'dark'], ['dark', 'light'], ['blue', 'light'], ['blue', 'dark'], ['light', 'light'], ['light', 'dim'], ['pink', 'light'], ['pink', 'dark']]) {
      await step(`x ${pal} ${theme}`, async () => {
        await patch({ palette: pal, level: 5, levelChosen: true });
        h.setFixture({ theme, tweets: TWEETS, extras: true });
        const x = await open(1100, 1500, 'https://x.com/home');
        await x.waitForTimeout(2000);
        const main = await x.locator('main').boundingBox();
        const clip = { x: main.x, y: 0, width: main.width, height: 1500 };
        await shot(x, `x-${pal}-on-${theme}`, { clip });
        // 「5 秒だけ見る」の帯と、傘のメニュー
        await x.locator('.sf-ph button', { hasText: '5 秒だけ見る' }).first().click();
        await x.waitForTimeout(300);
        const target = x.locator('article', { hasText: 'オムライス' });
        await target.hover();
        await target.locator('.sf-menu-btn').click();
        await x.waitForSelector('.sf-menu');
        await x.waitForTimeout(200);
        await shot(x, `x-${pal}-on-${theme}-peek-menu`, { clip: { x: main.x, y: 0, width: Math.min(1100 - main.x, main.width + 160), height: 900 } });
        await x.close();
      });
    }
    // ---- 開いたあとの帯（ボタンの名前と札、カーソルを合わせたときの説明）。語・FF14 勢・タグの 3 つの理由 ----
    const BAR_TWEETS = [
      { id: '301', handle: 'sora_mog', name: 'そら', text: 'クリアした！ヴァルドのところで泣いた', time: '5分' },
      { id: '302', handle: 'tomo_ff', name: 'ともだち', text: '今日の晩ごはんはカレーにしました' },
      { id: '303', handle: 'tag_user', name: 'たぐ', text: '#ネタバレ注意 きょうの感想を書きます' },
    ];
    {
      const reg = await open(380, 600, ext('popup/popup.html'));
      await reg.evaluate(() => chrome.runtime.sendMessage({ type: 'setAuthor', handle: 'tomo_ff', isFF14: true }));
      await reg.close();
    }
    for (const [pal, theme] of [['blue', 'light'], ['dark', 'dark']]) {
      await step(`bar ${pal} ${theme}`, async () => {
        await patch({ palette: pal, level: 3, levelChosen: true });
        h.setFixture({ theme, tweets: BAR_TWEETS });
        // 横 1280 で開くと、まんなかの列が本物の X と同じ 600px になる（1100 だと 462px に縮む）
        const x = await open(1280, 1000, 'https://x.com/home');
        await x.waitForTimeout(2000);
        for (let i = 0; i < 3; i++) {
          const b = x.locator('.sf-ph button', { hasText: '表示する' }).first();
          if (!(await b.count())) break;
          await b.click();
          await x.waitForTimeout(300);
        }
        const main = await x.locator('main').boundingBox();
        const clip = { x: main.x, y: 0, width: main.width, height: 620 };
        await x.mouse.move(5, 5);
        await shot(x, `bar-${pal}-on-${theme}`, { clip });
        // 帯の幅と、ボタンが何段に並んだか（写真と合わせて見る）
        const rows = await x.$$eval('.sf-revealbar', (bars) =>
          bars.map((bar) => {
            const bs = [...bar.querySelectorAll('button')].map((b) => ({ t: b.textContent, r: b.getBoundingClientRect() }));
            const tops = [...new Set(bs.map((b) => Math.round(b.r.top)))];
            return { width: Math.round(bar.getBoundingClientRect().width), height: Math.round(bar.getBoundingClientRect().height), rows: tops.length, buttons: bs.map((b) => `${b.t}=${Math.round(b.r.width)}px`) };
          })
        );
        console.log(`帯（${pal}・${theme}）:`, JSON.stringify(rows));
        for (const [name, text] of [['known', 'この語を外す'], ['wrong', 'この語は間違い'], ['author', 'FF14 勢から外す'], ['rehide', '隠す']]) {
          const b = x.locator('.sf-revealbar button', { hasText: text }).first();
          if (!(await b.count())) {
            console.log(`× 帯に「${text}」がない`);
            continue;
          }
          await b.hover();
          await x.waitForTimeout(150);
          await shot(x, `bar-${pal}-on-${theme}-tip-${name}`, { clip });
        }
        // キーボードで移ったとき（Tab）にも説明が出る
        await x.mouse.move(5, 5);
        await x.locator('.sf-revealbar button').first().focus();
        await x.keyboard.press('Tab');
        await x.waitForTimeout(150);
        await shot(x, `bar-${pal}-on-${theme}-tip-keyboard`, { clip });
        await x.close();
      });
    }
    {
      const reg = await open(380, 600, ext('popup/popup.html'));
      await reg.evaluate(() => chrome.runtime.sendMessage({ type: 'setAuthor', handle: 'tomo_ff', isFF14: null }));
      await reg.close();
    }
    await patch({ palette: 'blue', level: 3, levelChosen: true });
    h.setFixture({ theme: 'light' });

    // ---- 登録サイト ----
    for (const [name, url, w] of [['index', '/', 1440], ['index', '/', 390], ['guide', '/guide.html', 1440], ['guide', '/guide.html', 390], ['privacy', '/privacy.html', 1440], ['register', '/register.html', 1440], ['register', '/register.html', 390]]) {
      await step(`site ${name} ${w}`, async () => {
        const p = await open(w, 900, SITE + url);
        await p.waitForTimeout(1500);
        if (name === 'index') await shot(p, `site-${name}-${w}-top`);
        if (name === 'register') {
          await p.waitForSelector('#st-confirm:not(.hidden), #st-form:not(.hidden)');
          // 途中の状態（確認中・使えないブラウザ・拡張機能が見つからない・つながらない・クリアの確認）は、見た目だけ確かめる。
          // このブラウザには拡張機能が入っているので、表示を切り替えて撮る
          const states = ['st-checking', 'st-unsupported', 'st-missing', 'st-blocked', 'st-confirm'];
          const was = await p.evaluate((ids) => ids.concat('st-form').map((id) => [id, document.getElementById(id).classList.contains('hidden')]), states);
          for (const id of states) {
            await p.evaluate(([ids, id]) => ids.concat('st-form').forEach((x) => document.getElementById(x).classList.toggle('hidden', x !== id)), [states, id]);
            await shot(p, `site-${name}-${w}-${id}`);
          }
          await p.evaluate((was) => was.forEach(([id, hidden]) => document.getElementById(id).classList.toggle('hidden', hidden)), was);
          if (await p.isVisible('#st-confirm')) {
            await p.check('#cleared');
            await p.click('#go');
          }
          await p.fill('#words', '新しいキャラクターの名前\nボスの名前\nあ');
          await p.waitForTimeout(400);
        }
        await shot(p, `site-${name}-${w}`, { fullPage: true });
        await p.close();
      });
    }
    // 拡張機能が入っていないブラウザで開いたときの登録ページは、ここでは撮れない（このブラウザには入っているため）
    console.log(`shots/ に ${fs.readdirSync(OUT).length} 枚書き出しました`);
  } finally {
    await h.ctx.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
