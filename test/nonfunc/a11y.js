// 非機能: アクセシビリティ。axe-core で、拡張機能の画面（4 つの色すべて）と登録サイトを調べる。
//   - 重大（critical）・深刻（serious）の違反が 0 件（文字のコントラスト 4.5:1 を含む）
//   - キーボードだけで、ボタン・リンク・入力欄にすべて届き、フォーカスが目に見える
// 本番のサーバーには送らない（harness の差し替えと行き止まりの代理）。
//   node test/nonfunc/a11y.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch, serveSite } = require('../e2e/harness.js');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const SITE = 'http://localhost:8788';
const PALETTES = ['light', 'dark', 'blue', 'pink'];
const failures = [];

async function axe(page, label) {
  // 拡張機能の画面は CSP でインラインのスクリプトを禁じているので、CDP から直接読み込む
  await page.evaluate(AXE + ';0');
  const res = await page.evaluate(async () => {
    const r = await window.axe.run(document, { resultTypes: ['violations'] });
    return r.violations
      .filter((v) => v.impact === 'critical' || v.impact === 'serious')
      .map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, where: v.nodes.slice(0, 3).map((n) => n.target.join(' ')), why: v.nodes[0] && v.nodes[0].failureSummary }));
  });
  for (const v of res) failures.push(`${label}: ${v.id}（${v.impact}・${v.n} か所）${v.where.join(' | ')}\n    ${(v.why || '').split('\n').slice(0, 3).join(' / ')}`);
  return res.length;
}

// Tab を押し続けて、届いた要素とフォーカスの見え方を集める
async function keyboard(page, label) {
  const want = await page.evaluate(() =>
    [...document.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex]')]
      .filter((e) => e.getAttribute('tabindex') !== '-1') // 矢印キーで動く組（ロービング）は 1 組で 1 回
      .filter((e) => !e.disabled && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden')
      // 閉じた <details> の中身は、開くまで届かなくてよい（見出しの summary には届く）
      .filter((e) => { const d = e.closest('details:not([open])'); return !d || e === d.querySelector(':scope > summary'); })
      .filter((e) => !(e.type === 'radio' && !e.checked)) // ラジオは 1 組で 1 回
      .map((e) => e.id || e.textContent.trim().slice(0, 20) || e.getAttribute('aria-label') || e.tagName)
  );
  const seen = new Set();
  const invisible = [];
  for (let i = 0; i < want.length * 2 + 20; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      const cs = getComputedStyle(e);
      const visible = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none';
      return { key: e.id || e.textContent.trim().slice(0, 20) || e.getAttribute('aria-label') || e.tagName, visible };
    });
    if (!f) continue;
    seen.add(f.key);
    if (!f.visible) invisible.push(f.key);
  }
  const missing = want.filter((k) => !seen.has(k));
  if (missing.length) failures.push(`${label}: キーボードで届かない: ${missing.join('、')}`);
  if (invisible.length) failures.push(`${label}: フォーカスが見えない: ${[...new Set(invisible)].join('、')}`);
}

(async () => {
  const h = await launch();
  try {
    const ext = (p) => `chrome-extension://${h.extId}/src/${p}`;
    const pages = [
      ['ポップアップ', 'popup/popup.html', { width: 380, height: 600 }],
      ['設定', 'options/options.html', { width: 1100, height: 900 }],
      ['ようこそ', 'welcome/welcome.html', { width: 1000, height: 900 }],
    ];
    for (const palette of PALETTES) {
      await h.sw.evaluate(async (p) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: Object.assign({}, settings, { palette: p }) });
      }, palette);
      for (const [name, file, vp] of pages) {
        const p = await h.ctx.newPage();
        await p.setViewportSize(vp);
        await p.goto(ext(file));
        await p.waitForTimeout(500);
        const n = await axe(p, `${name}（${palette}）`);
        if (palette === 'blue') await keyboard(p, name);
        console.log(`${name}（${palette}）: 違反 ${n}`);
        await p.close();
      }
    }

    // 登録サイト（ライト・ダーク）
    for (const scheme of ['light', 'dark']) {
      await h.ctx.unroute(`${SITE}/**`);
      await h.ctx.route(`${SITE}/**`, serveSite(h.extId));
      for (const [name, url, setup] of [
        ['サイトのトップ', '/', null],
        ['登録ページ', '/register.html', async (p) => {
          await p.waitForSelector('#st-confirm:not(.hidden), #st-form:not(.hidden)');
          if (await p.isVisible('#st-confirm')) {
            await p.check('#cleared');
            await p.click('#go');
          }
          await p.fill('#words', 'ヴァルドの真実\nああ');
        }],
        ['使い方ガイド', '/guide.html', null],
        ['プライバシーポリシー', '/privacy.html', null],
      ]) {
        const p = await h.ctx.newPage();
        await p.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        await p.setViewportSize({ width: 1200, height: 900 });
        await p.goto(SITE + url);
        await p.waitForTimeout(600);
        if (setup) await setup(p);
        const n = await axe(p, `${name}（${scheme}）`);
        if (scheme === 'light') await keyboard(p, name);
        console.log(`${name}（${scheme}）: 違反 ${n}`);
        await p.close();
      }
    }
  } finally {
    await h.ctx.close();
  }
  if (failures.length) {
    console.error('\n' + failures.join('\n'));
    process.exit(1);
  }
  console.log('OK: アクセシビリティ（重大・深刻 0 件、キーボードで全部に届く）');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
