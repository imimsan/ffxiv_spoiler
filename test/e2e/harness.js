// 拡張機能を読み込んだ Chromium を立ち上げ、x.com への通信を検証用ページに差し替える。
// Playwright が必要（このリポジトリの依存には入れていない。手元で `npx playwright install chromium` など）。
const path = require('node:path');
const { chromium } = require('playwright');
const { page: fixturePage } = require('./fixture.js');
const { OFFLINE_ARGS } = require('../perf/offline.js');

const EXT = path.join(__dirname, '../../extension');
// 拡張機能が使う API の URL（extension/src/shared/config.js から読む）
const API_BASE = require('node:fs')
  .readFileSync(path.join(EXT, 'src/shared/config.js'), 'utf8')
  .match(/API_BASE: '([^']+)'/)[1];
const API_GLOB = API_BASE + '/**';

// 拡張機能の API_BASE への通信を、手元の wrangler dev に転送する
function forwardTo(base) {
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    try {
      const res = await fetch(base + url.pathname + url.search, {
        method: req.method(),
        headers: req.headers(),
        body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postData(),
      });
      const headers = {};
      res.headers.forEach((v, k) => (headers[k] = v));
      await route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
    } catch (e) {
      await route.fulfill({ status: 503, body: '' });
    }
  };
}

// site/ を http://localhost:8788 として配る（拡張機能 ID を差し込む）
function serveSite(extId) {
  const fs = require('node:fs');
  const dir = path.join(__dirname, '../../site');
  const types = {
    html: 'text/html; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8',
    svg: 'image/svg+xml',
    woff2: 'font/woff2',
    webp: 'image/webp',
    jpg: 'image/jpeg',
    png: 'image/png',
    txt: 'text/plain; charset=utf-8',
  };
  return (route) => {
    const p = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(dir, path.normalize(p));
    if (!file.startsWith(dir + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(file);
    if (p === 'config.js') body = body.toString('utf8').replace(/EXTENSION_ID: '[^']*'/, `EXTENSION_ID: '${extId}'`);
    route.fulfill({ contentType: types[p.split('.').pop()] || 'application/octet-stream', body });
  };
}

async function launch({ api, dpr } = {}) {
  const ctx = await chromium.launchPersistentContext('', {
    headless: false,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: dpr || 1,
    // OFFLINE_ARGS: ブラウザの通信はすべて行き止まりの代理を通す。差し替え（route）を漏れた通信も本番には届かない
    args: ['--headless=new', ...OFFLINE_ARGS, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let fixture = { theme: 'light' };
  await ctx.route('https://x.com/**', (r) =>
    r.fulfill({ contentType: 'text/html; charset=utf-8', body: fixturePage(fixture) })
  );
  if (typeof api === 'string') await ctx.route(API_GLOB, forwardTo(api));
  else if (api) await ctx.route(API_GLOB, api);
  else await ctx.route(API_GLOB, (r) => r.fulfill({ status: 503, body: '' }));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  // 入れた直後の初期設定（settings を作る）が終わるまで待つ。先に setLevel すると、初期設定に上書きされることがある
  await sw.evaluate(async () => {
    for (let i = 0; i < 100 && !(await chrome.storage.local.get('settings')).settings; i++) await new Promise((r) => setTimeout(r, 50));
  });
  await ctx.route('http://localhost:8788/**', serveSite(extId));
  return {
    ctx,
    sw,
    extId,
    setFixture(f) {
      fixture = f;
    },
    async storage() {
      return sw.evaluate(() => chrome.storage.local.get(null));
    },
    async sync() {
      return sw.evaluate(() => sync());
    },
    async setLevel(level) {
      await sw.evaluate(async (lv) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: Object.assign({}, settings, { level: lv, levelChosen: true }) });
      }, level);
    },
  };
}

module.exports = { launch, serveSite, forwardTo, API_GLOB };
