// 読みやすさ・操作しやすさの試験: 拡張機能を読み込んだ本物の Chromium（headless）で、X に近い見本を
// 4 つの色 × X の 3 つのテーマ（ライト・ダークブルー・ブラック）で開き、拡張機能が出す部品について次を確かめる。
//  1. 文字と背景の明るさの差（WCAG 2.1 AA: ふつうの文字 4.5 以上、太字 14px 以上・大きい文字 3 以上）
//  2. 画像のカバーの文字とカバーの色の差
//  3. ボタンにキーボードで移れて、名前（読み上げられる文字）がある
//
//   npm run flow   （設定の流れ・表示のくずれの試験と続けて流す）
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer');
const { page: mockPage } = require('./mock-x-layout.js');
const { offlineCopy, OFFLINE_ARGS } = require('./offline.js');

const EXT = offlineCopy(process.env.PERF_EXTENSION || path.join(__dirname, '../../extension'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const X_THEMES = { light: 'rgb(255, 255, 255)', dim: 'rgb(21, 32, 43)', dark: 'rgb(0, 0, 0)' };

async function audit(p) {
  return p.evaluate(() => {
    const rgb = (s) => {
      const m = /rgba?\(([^)]+)\)/.exec(s || '');
      if (!m) return null;
      const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 };
    };
    const lum = (c) => {
      const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const blend = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
    const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    // 要素の後ろの色（透明なら親をたどる。いちばん下はページの背景）
    const bgOf = (el) => {
      const layers = [];
      for (let n = el; n; n = n.parentElement) {
        const c = rgb(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
      }
      let base = rgb(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
      for (let i = layers.length - 1; i >= 0; i--) base = blend(layers[i], base);
      return base;
    };
    const bad = [];
    const roots = document.querySelectorAll('.sf-ph, .sf-mediabar, .sf-revealbar, .sf-mcover');
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        if (!t.data.trim()) continue;
        const el = t.parentElement;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        const fg = rgb(cs.color);
        const bg = bgOf(el);
        const r = ratio(blend(fg, bg), bg);
        const size = parseFloat(cs.fontSize);
        const bold = Number(cs.fontWeight) >= 700;
        const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
        if (r < need) bad.push(`文字「${t.data.trim().slice(0, 12)}」の明るさの差 ${r.toFixed(2)}（${need} 以上）`);
      }
      // アイコン（傘・目など）は 3 以上
      for (const svg of root.querySelectorAll('svg')) {
        const fill = rgb(getComputedStyle(svg).fill) || rgb(getComputedStyle(svg).color);
        if (!fill) continue;
        const bg = bgOf(svg.parentElement);
        const r = ratio(blend(fill, bg), bg);
        if (r < 3) bad.push(`アイコンの明るさの差 ${r.toFixed(2)}（3 以上）`);
      }
      // ボタン: キーボードで移れて、名前がある
      for (const b of root.querySelectorAll('button')) {
        if (b.tabIndex < 0 || b.disabled) bad.push(`ボタン「${b.textContent.trim()}」にキーボードで移れない`);
        if (!(b.textContent.trim() || b.getAttribute('aria-label'))) bad.push('名前のないボタンがある');
      }
    }
    // 画像のカバーの文字
    for (const m of document.querySelectorAll('[data-sf-action="blurMedia"] [data-testid="tweetPhoto"]')) {
      const a = getComputedStyle(m, '::after');
      const b = getComputedStyle(m, '::before');
      if (!a.content.includes('ネタバレ')) continue;
      const r = ratio(rgb(a.color), rgb(b.backgroundColor));
      if (r < 4.5) bad.push(`カバーの文字の明るさの差 ${r.toFixed(2)}（4.5 以上）`);
    }
    // 傘のボタン（投稿の左下）: X の背景に対して 3 以上、名前がある
    for (const btn of document.querySelectorAll('.sf-menu-btn')) {
      const cs = getComputedStyle(btn);
      const fg = rgb(cs.color);
      const op = Number(cs.opacity);
      const bg = bgOf(btn);
      const r = ratio(blend({ ...fg, a: fg.a * op }, bg), bg);
      if (r < 3) bad.push(`傘のボタンの明るさの差 ${r.toFixed(2)}（3 以上）`);
      if (!btn.getAttribute('aria-label')) bad.push('傘のボタンに名前がない');
      break;
    }
    return { bad: [...new Set(bad)], parts: roots.length };
  });
}

(async () => {
  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', ...OFFLINE_ARGS, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], defaultViewport: { width: 1000, height: 2400 } });
  let failed = 0;
  try {
    const sw = await (await b.waitForTarget((t) => t.type() === 'service_worker', { timeout: 20000 })).worker();
    await sleep(1000);
    for (const t of b.targets()) if (t.type() === 'page' && t.url().includes('welcome')) await (await t.page()).close();
    const x = await b.newPage();
    let theme = 'light';
    await x.setRequestInterception(true);
    x.on('request', (q) => (q.url().startsWith('https://x.com/') ? q.respond({ contentType: 'text/html; charset=utf-8', body: mockPage({ theme }).replace('body.dark{', `body.dim{background-color:${X_THEMES.dim};color:#f7f9f9}body.dark{`) }) : q.respond({ status: 503, body: '' })));
    for (const palette of ['light', 'dark', 'blue', 'pink']) {
      for (const t of Object.keys(X_THEMES)) {
        theme = t;
        await sw.evaluate(async (palette, myWords) => {
          const { settings } = await chrome.storage.local.get('settings');
          await chrome.storage.local.set({ settings: Object.assign({}, settings, { level: 5, levelChosen: true, palette }), introSeen: Date.now(), myWords });
        }, palette, enc([{ v: 'プロセカ', kind: 'spoiler' }]));
        await x.goto('https://x.com/home');
        await sleep(1800);
        // 「5 秒だけ見る」の帯も出しておく
        await x.evaluate(() => { const btn = [...document.querySelectorAll('.sf-ph button')].find((n) => n.textContent.includes('5')); if (btn) btn.click(); });
        await sleep(300);
        const r = await audit(x);
        const label = `色「${palette}」× X「${t}」（部品 ${r.parts} 個）`;
        if (!r.parts) r.bad.push('部品が出ていない');
        if (r.bad.length) {
          failed++;
          console.log(`✖ ${label}\n    ${r.bad.join('\n    ')}`);
        } else console.log(`✔ ${label}`);
      }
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
