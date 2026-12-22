// 設定の流れの試験: 拡張機能を読み込んだ本物の Chromium（headless）で、設定を変えるたびに
// X に似せたページの投稿の隠れ方がすぐ変わるかを確かめる（登録・取り消し・登録し直し・
// 「もう知っている」・「間違った語」・取り置き・関連語・FF14 勢・レベル）。
//
//   npm run flow
//
// 本物の X やサーバーには接続しない（x.com はこの見本に差し替え、ほかは 503 を返す）。
const path = require('node:path');
const fs = require('node:fs');
const puppeteer = require('puppeteer');
const { offlineCopy, OFFLINE_ARGS, DEAD } = require('./offline.js');

// 本番のサーバーにはつながない写しを使う（試験の語や FF14 勢を本番に送らない）
const EXT = offlineCopy(process.env.PERF_EXTENSION || path.join(__dirname, '../../extension'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const POSTS = [
  { h: 'taro1', text: 'きょうのトマトスープおいしい' },
  { h: 'taro2', text: 'カボチャの煮物をつくった' },
  { h: 'taro3', text: 'ふつうの投稿です' },
  { h: 'taro4', text: '写真です', photo: true },
  { h: 'taro5', text: 'なんでもない話' },
];
const html = `<!doctype html><html><body style="background-color:rgb(255,255,255)"><main><div data-testid="primaryColumn">
${POSTS.map((p, i) => `<div data-testid="cellInnerDiv"><article data-testid="tweet" style="display:flex"><div></div><div>
<div data-testid="User-Name"><a role="link" href="/${p.h}"><span>${p.h}</span></a><a href="/${p.h}"><span>@${p.h}</span></a><a href="/${p.h}/status/${900 + i}"><time>1分</time></a></div>
<div data-testid="tweetText"><span>${p.text}</span></div>
${p.photo ? '<div data-testid="tweetPhoto" style="height:100px;background:#39f"></div>' : ''}
</div></article></div>`).join('')}
</div></main></body></html>`;

const S = 'show';
const H = 'hide';
const B = 'blurMedia';

(async () => {
  const b = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', ...OFFLINE_ARGS, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let failed = 0;
  try {
    const sw = await (await b.waitForTarget((t) => t.type() === 'service_worker', { timeout: 20000 })).worker();
    await sleep(1000);
    // 本番のサーバーにつながっていないことを先に確かめる
    const api = await sw.evaluate(() => self.SF && SF.CONFIG.API_BASE);
    if (api !== DEAD) throw new Error(`送り先が本番のままです: ${api}`);
    await sw.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: Object.assign({}, settings, { level: 3, levelChosen: true }), introSeen: Date.now() });
    });
    for (const t of b.targets()) if (t.type() === 'page' && t.url().includes('welcome')) await (await t.page()).close();

    const x = await b.newPage();
    await x.setRequestInterception(true);
    x.on('request', (q) =>
      q.url().startsWith('https://x.com/') ? q.respond({ contentType: 'text/html; charset=utf-8', body: html }) : q.respond({ status: 503, body: '' }),
    );
    await x.goto('https://x.com/home');

    // 設定ページと同じく、拡張機能のページからメッセージを送る
    const id = sw.url().split('/')[2];
    const opt = await b.newPage();
    await opt.goto(`chrome-extension://${id}/src/popup/popup.html`);
    const call = (msg) => opt.evaluate((m) => chrome.runtime.sendMessage(m), msg);
    const level = (n) => opt.evaluate(async (lv) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: Object.assign({}, settings, { level: lv }) });
    }, n);

    const read = () => x.evaluate(() => Object.fromEntries([...document.querySelectorAll('article')].map((a) => [a.dataset.sfH, a.dataset.sfAction || '-'])));
    async function expect(label, want) {
      await x.bringToFront();
      const t0 = Date.now();
      let got;
      for (;;) {
        got = await read();
        const ok = Object.entries(want).every(([h, a]) => got[h] === a);
        if (ok) break;
        if (Date.now() - t0 > 6000) {
          failed++;
          console.log(`✖ ${label}\n    期待 ${JSON.stringify(want)}\n    実際 ${JSON.stringify(got)}`);
          return;
        }
        await sleep(150);
      }
      console.log(`✔ ${label} (${Date.now() - t0}ms)`);
    }
    const W = 'トマトスープ';
    const all = (o) => Object.assign({ taro1: S, taro2: S, taro3: S, taro4: S, taro5: S }, o);

    await expect('最初はどれも出ている', all({}));
    // ネタバレ語
    await call({ type: 'addWord', value: W, kind: 'spoiler' });
    await expect('語を登録すると隠れる', all({ taro1: H }));
    await call({ type: 'removeMyWord', value: W, kind: 'spoiler' });
    await expect('語を取り消すと出る', all({}));
    await call({ type: 'addWord', value: W, kind: 'spoiler' });
    await expect('取り消したあと登録し直すと隠れる', all({ taro1: H }));
    // もう知っている
    await call({ type: 'markKnown', words: [W] });
    await expect('「もう知っている」にすると出る', all({}));
    await call({ type: 'unmarkKnown', value: W });
    await expect('「もう知っている」を取り消すと隠れる', all({ taro1: H }));
    await call({ type: 'markKnown', words: [W] });
    await call({ type: 'removeMyWord', value: W, kind: 'spoiler' });
    await expect('知っている語を取り消すと出る', all({}));
    await call({ type: 'addWord', value: W, kind: 'spoiler' });
    await expect('知っている語を登録し直すと隠れる', all({ taro1: H }));
    // 間違った語
    await call({ type: 'reportWrong', words: [W] });
    await expect('「間違った語」にすると出る', all({}));
    await call({ type: 'addWord', value: W, kind: 'spoiler' });
    await expect('間違った語を登録し直すと隠れる', all({ taro1: H }));
    await call({ type: 'removeMyWord', value: W, kind: 'spoiler' });
    // 選んで登録（取り置き）
    await call({ type: 'addWordHeld', value: W, kind: 'spoiler' });
    await expect('選んで登録すると隠れる', all({ taro1: H }));
    await call({ type: 'removeMyWord', value: W });
    await expect('取り置きを取り消すと出る', all({}));
    await call({ type: 'addWordHeld', value: W, kind: 'spoiler' });
    await expect('取り置きを取り消したあと選び直すと隠れる', all({ taro1: H }));
    await call({ type: 'reportWrong', words: [W] });
    await call({ type: 'addWordHeld', value: W, kind: 'spoiler' });
    await expect('間違った語にしたあと取り置き直すと隠れる', all({ taro1: H }));
    await call({ type: 'removeMyWord', value: W });
    await expect('取り置きをもう一度取り消すと出る', all({}));
    // FF14 関連語
    await call({ type: 'addWord', value: 'カボチャ', kind: 'related' });
    await expect('関連語を登録すると隠れる', all({ taro2: H }));
    await call({ type: 'removeMyWord', value: 'カボチャ', kind: 'related' });
    await expect('関連語を取り消すと出る', all({}));
    await call({ type: 'addWord', value: 'カボチャ', kind: 'related' });
    await expect('関連語を登録し直すと隠れる', all({ taro2: H }));
    await call({ type: 'markKnown', words: ['カボチャ'] });
    await call({ type: 'removeMyWord', value: 'カボチャ', kind: 'related' });
    await call({ type: 'addWord', value: 'カボチャ', kind: 'related' });
    await expect('知っている関連語を登録し直すと隠れる', all({ taro2: H }));
    // FF14 勢: 自分で登録した人はオフ以外のどのレベルでも丸ごと隠す
    await call({ type: 'setAuthor', handle: 'taro3', isFF14: true });
    await call({ type: 'setAuthor', handle: 'taro4', isFF14: true });
    await expect('FF14 勢に登録すると隠れる（文字だけの投稿も）', all({ taro2: H, taro3: H, taro4: H }));
    await call({ type: 'setAuthor', handle: 'taro3', isFF14: null });
    await expect('FF14 勢の登録を取り消すと出る', all({ taro2: H, taro4: H }));
    await call({ type: 'setAuthor', handle: 'taro3', isFF14: true });
    await expect('FF14 勢に登録し直すと隠れる', all({ taro2: H, taro3: H, taro4: H }));
    await call({ type: 'setAuthor', handle: 'taro4', isFF14: false });
    await expect('「FF14 勢から外す」と出る', all({ taro2: H, taro3: H }));
    await level(4);
    await expect('レベル 4 でも同じ', all({ taro2: H, taro3: H }));
    // レベル
    await level(1);
    await expect('レベル 1: 関連語では隠さない。自分で登録した FF14 勢は隠す', all({ taro3: H }));
    await call({ type: 'addWord', value: W, kind: 'spoiler' });
    await expect('レベル 1 でもネタバレ語は隠れる', all({ taro1: H, taro3: H }));
    await call({ type: 'setAuthor', handle: 'taro3', isFF14: null });
    await expect('レベル 1 で FF14 勢を取り消すと出る', all({ taro1: H }));
    await level(3);
    await expect('レベル 3 に戻すと関連語も隠れる', all({ taro1: H, taro2: H }));
    await level(0);
    await expect('オフにするとどれも出る', all({}));
    await level(3);
    await expect('オンに戻すとまた隠れる', all({ taro1: H, taro2: H }));
    // ポップアップの「このタブで隠した投稿」はアイコンではなく X のタブに聞く
    const count = await opt.evaluate(async () => {
      const tabs = await chrome.tabs.query({ url: 'https://x.com/*' });
      const r = await chrome.tabs.sendMessage(tabs[0].id, { type: 'tabCount' });
      return { r, badge: await chrome.action.getBadgeText({ tabId: tabs[0].id }) };
    });
    if (count.r && count.r.count === 2 && count.badge === '') console.log('✔ 隠した数はポップアップで分かり、アイコンには出ない');
    else {
      failed++;
      console.log('✖ 隠した数', JSON.stringify(count));
    }
  } finally {
    await b.close();
    fs.rmSync(EXT, { recursive: true, force: true });
  }
  console.log(failed ? `\n${failed} 件失敗` : '\nすべて通りました');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
