// 拡張機能を読み込んだ Chromium を立ち上げ、x.com への通信を検証用ページに差し替える。
// Playwright が必要（このリポジトリの依存には入れていない。手元で `npx playwright install chromium` など）。
const path = require('node:path');
const { chromium } = require('playwright');
const { page: fixturePage } = require('./fixture.js');

const EXT = path.join(__dirname, '../../extension');

async function launch({ api } = {}) {
  const ctx = await chromium.launchPersistentContext('', {
    headless: false,
    viewport: { width: 1280, height: 800 },
    args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let fixture = { theme: 'light' };
  await ctx.route('https://x.com/**', (r) =>
    r.fulfill({ contentType: 'text/html; charset=utf-8', body: fixturePage(fixture) })
  );
  if (api) await ctx.route('https://ffxiv-spoiler-api.example.workers.dev/**', api);
  else await ctx.route('https://ffxiv-spoiler-api.example.workers.dev/**', (r) => r.fulfill({ status: 503, body: '' }));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  return {
    ctx,
    sw,
    extId,
    setFixture(f) {
      fixture = f;
    },
    async setLevel(level) {
      await sw.evaluate(async (lv) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: Object.assign({}, settings, { level: lv }) });
      }, level);
    },
  };
}

module.exports = { launch };
