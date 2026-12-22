// 非機能: 文字の読みやすさ（WCAG 2.1 AA）を、実際に描かれた画素で測る。
//   情景の絵・すりガラス・グラデーションの上の文字は、axe では「判定できない」になって素通りする。
//   そこで、文字だけを透明にした画面を撮り、文字のあった場所の画素と文字の色の差を出す。
//   絵の明るさは場所で変わるので、いちばん差の小さいほうから 2% のところで判定する（角やふち、1 画素だけの線に引っぱられないように）。
//   - ふつうの文字 4.5 以上、大きい文字（24px 以上・太字 18.66px 以上）3 以上
//   - ポップアップ・設定・ようこそ・X の上の部品 × 4 つの色（X は明るいテーマと黒のテーマ）
// 本番のサーバーには送らない（harness の差し替えと行き止まりの代理）。
//   node test/nonfunc/contrast.js
const zlib = require('node:zlib');
const { launch } = require('../e2e/harness.js');

const PALETTES = (process.env.PALETTES || 'light,dark,blue,pink').split(',');
const failures = [];
let measured = 0;

// PNG を読む（8 ビット・RGB か RGBA・飛び越しなし。画面の写真はこの形）。画像のための部品を増やさないために、ここで開く
function decodePng(buf) {
  let at = 8;
  let w = 0;
  let h = 0;
  let ch = 4;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      ch = { 2: 3, 6: 4 }[body[9]];
      if (body[8] !== 8 || !ch || body[12]) throw new Error('読めない PNG');
    } else if (type === 'IDAT') idat.push(body);
    at += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const row = w * ch;
  const out = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)];
    for (let i = 0; i < row; i++) {
      const v = raw[y * (row + 1) + 1 + i];
      const a = i >= ch ? out[y * row + i - ch] : 0;
      const b = y ? out[(y - 1) * row + i] : 0;
      const c = y && i >= ch ? out[(y - 1) * row + i - ch] : 0;
      let p = 0;
      if (f === 1) p = a;
      else if (f === 2) p = b;
      else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) {
        const e = a + b - c;
        const pa = Math.abs(e - a);
        const pb = Math.abs(e - b);
        const pc = Math.abs(e - c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * row + i] = v + p;
    }
  }
  return { w, h, at: (x, y) => [out[y * row + x * ch], out[y * row + x * ch + 1], out[y * row + x * ch + 2]] };
}

const lin = Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});
const lum = (c) => 0.2126 * lin[Math.round(c[0])] + 0.7152 * lin[Math.round(c[1])] + 0.0722 * lin[Math.round(c[2])];
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** 画面に見えている文字を集め、文字を消した写真と突き合わせる。roots: 調べる部品（既定はページ全体） */
async function contrast(page, label, roots = 'body') {
  const texts = await page.evaluate((roots) => {
    const out = [];
    const rgba = (s) => {
      const v = (/rgba?\(([^)]+)\)/.exec(s) || [])[1];
      if (v) {
        const n = v.split(/[ ,/]+/).filter(Boolean).map(Number);
        return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1];
      }
      // color-mix などで color(srgb …) と返ることがある
      const m = /color\(srgb ([^)]+)\)/.exec(s);
      const n = m[1].split(/[ /]+/).filter(Boolean).map(Number);
      return [n[0] * 255, n[1] * 255, n[2] * 255, n.length > 3 ? n[3] : 1];
    };
    for (const root of document.querySelectorAll(roots)) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        const s = t.data.trim();
        const el = t.parentElement;
        if (!s || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest(':disabled')) continue;
        const cs = getComputedStyle(el);
        let opacity = 1;
        let unseen = false; // 読み上げだけの文字（1px の箱に入れて切ってある）
        for (let n = el; n; n = n.parentElement) {
          const c = getComputedStyle(n);
          opacity *= Number(c.opacity);
          if (c.overflowX === 'hidden' && c.position === 'absolute' && n.offsetWidth <= 2) unseen = true;
        }
        if (unseen) continue;
        const range = document.createRange();
        range.selectNodeContents(t);
        for (const r of range.getClientRects()) {
          // 画面の外は見ない
          if (r.width < 3 || r.height < 3 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
          const mid = document.elementFromPoint(Math.min(r.left + r.width / 2, innerWidth - 1), Math.min(r.top + r.height / 2, innerHeight - 1));
          if (!mid || !(mid === el || el.contains(mid) || mid.contains(el))) continue; // ほかの部品の下に隠れている
          out.push({ s: s.slice(0, 18), x: r.left, y: r.top, w: r.width, h: r.height, color: rgba(cs.color), opacity, size: parseFloat(cs.fontSize), bold: Number(cs.fontWeight) >= 700 });
        }
      }
    }
    return out;
  }, roots);
  const css = await page.addStyleTag({
    content: '*, *::before, *::after { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; transition: none !important; animation: none !important; }',
  });
  const png = decodePng(await page.screenshot());
  await css.evaluate((n) => n.remove());
  const worst = new Map();
  for (const t of texts) {
    const need = t.size >= 24 || (t.bold && t.size >= 18.66) ? 3 : 4.5;
    const alpha = t.color[3] * t.opacity;
    const all = [];
    // 端の 1 画素は、となりの色（語に付けた印など）が混ざるので外す
    for (let y = Math.max(0, Math.ceil(t.y) + 1); y < Math.min(png.h, Math.floor(t.y + t.h) - 1); y++) {
      for (let x = Math.max(0, Math.ceil(t.x) + 1); x < Math.min(png.w, Math.floor(t.x + t.w) - 1); x++) {
        const bg = png.at(x, y);
        const fg = alpha >= 1 ? t.color : [0, 1, 2].map((i) => t.color[i] * alpha + bg[i] * (1 - alpha));
        all.push(ratio(lum(fg), lum(bg)));
      }
    }
    if (!all.length) continue;
    measured++;
    all.sort((a, b) => a - b);
    const r = all[Math.floor(all.length * 0.02)];
    if (r < need && r < (worst.get(t.s) || { r: 99 }).r) worst.set(t.s, { r, need, size: t.size });
  }
  for (const [s, v] of worst) failures.push(`${label}:「${s}」${v.r.toFixed(2)}:1（${v.need} 以上・${v.size}px）`);
  console.log(`${worst.size ? '×' : '○'} ${label}（文字 ${texts.length} か所${worst.size ? `・足りない ${worst.size}` : ''}）`);
}

const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const D = 86400000;
// 語も人もすべて架空
const TWEETS = [
  { id: '961', handle: 'a_user', name: 'いちばん', text: 'まさかヴァルドが最後にあんなことになるなんて' },
  { id: '962', handle: 'b_user', name: 'にばんめ', text: '景色の写真', media: '#fb8500, #ffb703' },
  { id: '963', handle: 'c_user', name: 'さんばん', text: 'ヴァルドの話をもうひとつ' },
  { id: '964', handle: 'd_user', name: 'よんばん', text: 'ミルシェの話' },
];

(async () => {
  const h = await launch({
    api: (route) => {
      const p = new URL(route.request().url()).pathname;
      if (p === '/v1/version') return route.fulfill({ json: { list: 11, config: 0, checkSeconds: 60 } });
      if (p === '/v1/list') return route.fulfill({ json: { version: 11, spoiler: enc(['ヴァルド']), related: enc([]), authors: enc([]), posts: enc(['964']), counts: { spoiler: 1, related: 0, authors: 0, posts: 1 } } });
      return route.fulfill({ json: { ok: true, reporters: 1, published: false } });
    },
  });
  const ext = (p) => `chrome-extension://${h.extId}/src/${p}`;
  const patch = (o) => h.sw.evaluate(async (o) => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: Object.assign({}, settings, o) });
  }, o);
  const ready = (p, m = 'sf-ready') => p.waitForFunction((m) => performance.getEntriesByName(m).length > 0, m);
  try {
    await h.sw.evaluate(() => sync());
    await h.sw.evaluate(() => chrome.storage.local.set({ hits: 1284, introSeen: Date.now(), readLater: [{ id: '900', h: 'mog', r: 'spoiler', t: Date.now() }] }));
    const ON = { level: 3, levelChosen: true, lastLevel: 3, offAt: null, offUntil: null, clearedAt: null };
    for (const palette of PALETTES) {
      // ---- ポップアップ ----
      const pop = await h.ctx.newPage();
      await pop.setViewportSize({ width: 380, height: 600 });
      const popup = async (name, set, act) => {
        await patch(Object.assign({ palette }, ON, set));
        await pop.goto(ext('popup/popup.html'));
        await ready(pop, 'sf-tab');
        if (act) await act();
        await pop.waitForTimeout(500);
        await contrast(pop, `ポップアップ・${name}（${palette}）`);
      };
      await popup('ひらいた傘', {});
      await popup('閉じた傘', { level: 0, lastLevel: 5, offAt: Date.now() - 480000, offUntil: Date.now() + 3120000 });
      await popup('クリアした', { level: 0, clearedAt: Date.now() });
      await popup('数の内訳', {}, () => pop.click('#stats-box summary'));
      await popup('細かく選ぶ', { level: 4 }, () => pop.click('#fine summary'));
      await popup('閉じる前の 5 秒', {}, () => pop.click('#power'));
      await pop.close();

      // ---- 設定・ようこそ ----
      await patch(Object.assign({ palette }, ON));
      const opt = await h.ctx.newPage();
      await opt.setViewportSize({ width: 1100, height: 3600 });
      await opt.goto(ext('options/options.html'));
      await ready(opt);
      await opt.waitForTimeout(400);
      await contrast(opt, `設定（${palette}）`);
      await opt.close();
      const wel = await h.ctx.newPage();
      await wel.setViewportSize({ width: 1100, height: 860 });
      await wel.goto(ext('welcome/welcome.html'));
      await wel.waitForTimeout(600);
      await contrast(wel, `ようこそ 1（${palette}）`);
      await wel.click('#next');
      await wel.waitForTimeout(300);
      await contrast(wel, `ようこそ 2（${palette}）`);
      await wel.click('#demo button:has-text("表示する")');
      await wel.waitForTimeout(200);
      await contrast(wel, `ようこそ 2・開いた見本（${palette}）`);
      await wel.click('#next');
      await wel.waitForTimeout(300);
      await contrast(wel, `ようこそ 3（${palette}）`);
      await wel.close();

      // ---- X の上 ----
      for (const theme of ['light', 'dark']) {
        const tag = `${palette} × X ${theme}`;
        await patch(Object.assign({ palette }, ON, { level: 5 }));
        h.setFixture({ theme, tweets: TWEETS });
        const x = await h.ctx.newPage();
        await x.setViewportSize({ width: 1100, height: 1300 });
        await x.goto('https://x.com/home');
        await x.waitForFunction((n) => document.querySelectorAll('article[data-sf-done]').length >= n, TWEETS.length);
        await x.waitForTimeout(300);
        await contrast(x, `X・カバー（${tag}）`, '.sf-ph, .sf-mcover');
        await x.click('article[data-sf-key="961"] .sf-ph button:has-text("5 秒だけ見る")');
        await x.click('article[data-sf-key="963"] .sf-ph button:has-text("表示する")');
        await x.waitForTimeout(200);
        await contrast(x, `X・帯（${tag}）`, '.sf-revealbar');
        await x.hover('article[data-sf-key="963"]');
        await x.click('article[data-sf-key="963"] .sf-menu-btn');
        await x.waitForSelector('.sf-menu');
        await contrast(x, `X・傘のメニュー（${tag}）`, '.sf-menu');
        await x.click('.sf-menu button >> nth=0');
        await x.waitForSelector('.sf-toast');
        await x.waitForTimeout(400);
        await contrast(x, `X・お知らせ（${tag}）`, '.sf-toast');
        await x.close();
      }
    }
  } finally {
    await h.ctx.close();
  }
  if (failures.length) {
    console.error(`\n読みにくい文字が ${failures.length} か所:\n${failures.join('\n')}`);
    process.exit(1);
  }
  console.log(`OK: 文字の読みやすさ（画素で ${measured} か所を測った）`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
