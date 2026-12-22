// 表示のくずれ・チカチカの試験: 拡張機能を読み込んだ本物の Chromium（headless）で、X の画面の作りに近い見本
// （test/perf/mock-x-layout.js）を開き、次を確かめる。
//  1. 画像・動画のカバーが X の画像と同じ場所・大きさにかかる（X の位置の決め方を上書きしない）
//  2. 引用の中の小さな画像には、文字を出さず傘の印だけ（文字がはみ出さない）
//  3. 投稿どうしが重ならない
//  4. X が自分で描き直しても、拡張機能は付け直しをくり返さない（チカチカしない）。
//     X が隠した部分（リンクのカード）の中身を外しても、出す・隠すをくり返さない
//
//   npm run flow   （設定の流れの試験と続けて流す）
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer');
const { page: mockPage } = require('./mock-x-layout.js');
const { offlineCopy, OFFLINE_ARGS } = require('./offline.js');

const EXT = offlineCopy(process.env.PERF_EXTENSION || path.join(__dirname, '../../extension'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');

async function check(p, label) {
  const r = await p.evaluate(() => {
    const out = { bad: [] };
    const SEL = '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]';
    for (const a of document.querySelectorAll('article')) {
      if (!a.dataset.sfDone) out.bad.push('判定されていない投稿がある');
      if (a.dataset.sfAction !== 'blurMedia') continue;
      for (const m of a.querySelectorAll(SEL)) {
        const cs = getComputedStyle(m);
        if (cs.position !== 'absolute') out.bad.push(`画像の位置の決め方が変わった（${cs.position}）`);
        const box = m.parentElement.getBoundingClientRect();
        const mr = m.getBoundingClientRect();
        if (Math.abs(box.height - mr.height) > 1 || Math.abs(box.width - mr.width) > 1) out.bad.push(`カバーの大きさが画像と違う（${Math.round(mr.width)}x${Math.round(mr.height)} / ${Math.round(box.width)}x${Math.round(box.height)}）`);
        const before = getComputedStyle(m, '::before');
        if (before.content === 'none') out.bad.push('カバーが出ていない');
        const after = getComputedStyle(m, '::after').content;
        if (mr.width < 160 && after.includes('ネタバレ')) out.bad.push(`小さい画像（幅 ${Math.round(mr.width)}）に文字が出ている`);
      }
    }
    // リンクのカードの説明文に FF14 がある投稿は、隠したまま（カードの中身を X が外しても出さない）
    // （画面の外の投稿は、X がまだカードを描いていないので対象外）
    // 「画面の中」は、投稿の上端ではなくカードそのものの位置で決める（X がカードを描くのは、カードが画面に入ったとき。
    //  投稿の上端だけが画面に入り、カードがまだ画面の下にあるときは、X は説明文を描いていないので判定できない。
    //  2026-12-21: 案内と帯の高さが変わって、ちょうどこの境目に投稿が来たため、見分け方を正しくした）
    for (const a of document.querySelectorAll('article[data-sf-h="lily_doll3"]')) {
      if (a.dataset.sfAction === 'hide') continue;
      const w = a.querySelector('[data-testid="card.wrapper"]');
      const r = w ? w.getBoundingClientRect() : null;
      if (r && r.height && r.top < innerHeight && r.bottom > 0) out.bad.push(`カードに FF14 がある投稿が「${a.dataset.sfAction}」になっている（カードの位置 ${Math.round(r.top)}〜${Math.round(r.bottom)} / 画面の高さ ${innerHeight}）`);
    }
    const cells = [...document.querySelectorAll('[data-testid="cellInnerDiv"]')].map((c) => c.getBoundingClientRect()).sort((x, y) => x.top - y.top);
    for (let i = 1; i < cells.length; i++) if (cells[i].top < cells[i - 1].bottom - 1) out.bad.push(`投稿どうしが ${Math.round(cells[i - 1].bottom - cells[i].top)}px 重なっている`);
    // 拡張機能の帯・案内が、その投稿の枠の中に収まっている
    for (const a of document.querySelectorAll('article')) {
      const ar = a.getBoundingClientRect();
      const groups = [...a.querySelectorAll('[role="group"]')].map((g) => g.getBoundingClientRect()).filter((g) => g.height);
      for (const n of a.querySelectorAll('.sf-mediabar, .sf-ph, .sf-revealbar, .sf-mcover')) {
        if (n.closest('article') !== a) continue;
        const nr = n.getBoundingClientRect();
        if (nr.top < ar.top - 1 || nr.bottom > ar.bottom + 1) out.bad.push('帯が投稿の枠からはみ出している');
        // 帯が投稿のボタンの行（返信・いいねなど）に重なっていない（2026-12-20 報告）
        if (groups.some((g) => nr.top < g.bottom - 1 && nr.bottom > g.top + 1)) out.bad.push('帯がボタンの行に重なっている');
      }
    }
    return out;
  });
  const bad = [...new Set(r.bad)];
  console.log(bad.length ? `✖ ${label}\n    ${bad.join('\n    ')}` : `✔ ${label}`);
  return bad.length;
}

// X が描き直すあいだに、拡張機能が付け直した回数（判定の印・帯・カバーの付け外し）と、並べ直しの回数
async function churn(p, ms) {
  await p.evaluate(() => {
    const W = (window.__churn = { attrs: 0, nodes: 0, relayouts: 0 });
    const own = (n) => n.nodeType === 1 && /(^| )sf-/.test(n.className || '');
    window.__churnObs = new MutationObserver((rs) => {
      for (const r of rs) {
        if (r.type === 'attributes') {
          if (r.attributeName === 'style' && r.target.dataset.testid === 'cellInnerDiv') W.relayouts++;
          else if (r.attributeName.startsWith('data-sf-')) W.attrs++;
        } else {
          for (const n of r.addedNodes) if (own(n)) W.nodes++;
          for (const n of r.removedNodes) if (own(n)) W.nodes++;
        }
      }
    });
    window.__churnObs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-sf-action', 'data-sf-done', 'data-sf-media', 'data-sf-bar', 'data-sf-gen'] });
  });
  await sleep(ms);
  return p.evaluate(() => { window.__churnObs.disconnect(); return window.__churn; });
}

(async () => {
  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', ...OFFLINE_ARGS, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`], defaultViewport: { width: 1000, height: 2400 } });
  let failed = 0;
  try {
    const sw = await (await b.waitForTarget((t) => t.type() === 'service_worker', { timeout: 20000 })).worker();
    await sleep(1000);
    for (const t of b.targets()) if (t.type() === 'page' && t.url().includes('welcome')) await (await t.page()).close();
    const x = await b.newPage();
    await x.setRequestInterception(true);
    x.on('request', (q) => (q.url().startsWith('https://x.com/') ? q.respond({ contentType: 'text/html; charset=utf-8', body: mockPage() }) : q.respond({ status: 503, body: '' })));
    for (const level of [5, 3]) {
      await sw.evaluate(async (level, myWords) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: Object.assign({}, settings, { level, levelChosen: true, palette: 'blue' }), introSeen: Date.now(), myWords, manualAuthors: { haru: true } });
      }, level, enc([{ v: 'プロセカ', kind: 'spoiler' }]));
      await x.goto('https://x.com/home');
      await sleep(2500);
      failed += await check(x, `レベル ${level}: 置き方・大きさ・重なり`);
      const c = await churn(x, 4000);
      const ok = c.attrs === 0 && c.nodes === 0 && c.relayouts === 0;
      if (!ok) failed++;
      console.log(`${ok ? '✔' : '✖'} レベル ${level}: X が描き直しても付け直さない（印 ${c.attrs} 回・部品 ${c.nodes} 回・並べ直し ${c.relayouts} 回）`);
      await x.evaluate(() => __mock.addMore());
      await sleep(1500);
      failed += await check(x, `レベル ${level}: 投稿が増えたあと`);
      const c2 = await churn(x, 3000);
      const ok2 = c2.attrs === 0 && c2.nodes === 0 && c2.relayouts === 0;
      if (!ok2) failed++;
      console.log(`${ok2 ? '✔' : '✖'} レベル ${level}: 増えたあとも付け直さない（印 ${c2.attrs} 回・部品 ${c2.nodes} 回・並べ直し ${c2.relayouts} 回）`);
      // 傘のボタンは、ふだんは出さず（スクロールが重くなるため）、マウスを乗せたとき・キーボードで選んだときに出す
      const btn = await x.evaluate(async () => {
        const a = [...document.querySelectorAll('article[data-sf-action="show"], article[data-sf-action="blurMedia"]')][0];
        const b = a && a.querySelector(':scope > .sf-menu-btn');
        if (!b) return { none: true };
        const shown = () => getComputedStyle(b).display !== 'none';
        const idle = shown();
        a.focus();
        const focused = shown();
        a.blur();
        return { idle, focused, id: a.dataset.sfKey };
      });
      if (!btn.none) {
        const art = await x.$(`article[data-sf-key="${btn.id}"]`);
        await art.hover();
        const hovered = await x.evaluate((id) => getComputedStyle(document.querySelector(`article[data-sf-key="${id}"] > .sf-menu-btn`)).display !== 'none', btn.id);
        await x.mouse.move(0, 0);
        const ok3 = !btn.idle && btn.focused && hovered;
        if (!ok3) failed++;
        console.log(`${ok3 ? '✔' : '✖'} レベル ${level}: 傘のボタンはふだん出さず、マウス・キーボードで出る（ふだん ${btn.idle}・キーボード ${btn.focused}・マウス ${hovered}）`);
      } else {
        failed++;
        console.log(`✖ レベル ${level}: 傘のボタンが見つからない`);
      }
      if (process.env.LAYOUT_SHOT) await x.screenshot({ path: `${process.env.LAYOUT_SHOT}-${level}.png` });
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
