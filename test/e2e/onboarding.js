// 初めて入れたときの流れ（仕様 2.20）:
// 入れる前から開いていた X のタブにも再読み込みなしで効くこと、
// 初めて X を開いたときに「守っています」が一度だけ出ること、ようこそ画面が開くことを確かめる。
// 拡張機能を後から入れるため、Chromium を CDP で起動し Extensions.loadUnpacked を使う。
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const { page: fixturePage } = require('./fixture.js');
const { API_GLOB } = require('./harness.js');
const { OFFLINE_ARGS } = require('../perf/offline.js');

const EXT = path.join(__dirname, '../../extension');
const PORT = 9300 + Math.floor(Math.random() * 500);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-onb-'));
  const proc = spawn(chromium.executablePath(), [
    '--headless=new', `--remote-debugging-port=${PORT}`, '--enable-unsafe-extension-debugging',
    `--user-data-dir=${dir}`, '--no-first-run', '--no-sandbox', ...OFFLINE_ARGS, 'about:blank',
  ], { stdio: 'ignore' });
  let b;
  for (let i = 0; i < 40 && !b; i++) {
    await new Promise((r) => setTimeout(r, 250));
    b = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null);
  }
  try {
    const ctx = b.contexts()[0];
    await ctx.route('https://x.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: fixturePage({ theme: 'light' }) }));
    await ctx.route(API_GLOB, (r) => r.fulfill({ status: 503, body: '' }));
    const x = await ctx.newPage();
    await x.goto('https://x.com/home');
    await x.waitForTimeout(800);
    assert.strictEqual(await x.evaluate(() => document.querySelectorAll('[data-sf-done]').length), 0, '入れる前は何もしていない');

    const cdp = await b.newBrowserCDPSession();
    await cdp.send('Extensions.loadUnpacked', { path: EXT });
    await x.waitForTimeout(3000);
    await x.bringToFront();
    // 混んだ機械では、判定が落ち着いてから出る通知が 3 秒に間に合わないことがあるので、出るまで待つ（出なければ、下で失敗にする）
    await x.waitForSelector('.sf-toast .sf-msg', { timeout: 15000 }).catch(() => {});
    const after = await x.evaluate(() => ({
      done: document.querySelectorAll('[data-sf-done]').length,
      toast: (document.querySelector('.sf-toast .sf-msg') || {}).textContent || '',
    }));
    assert.ok(after.done > 0, '開いていたタブにも効いている');
    assert.match(after.toast, /守っています/, '初回の通知が出る');
    assert.ok(ctx.pages().some((p) => p.url().includes('/welcome/welcome.html')), 'ようこそ画面が開く');

    await x.reload();
    await x.waitForTimeout(3000);
    assert.ok(!(await x.evaluate(() => !!document.querySelector('.sf-toast'))), '通知は一度だけ');
    console.log(`OK: 開いていたタブに効く（判定 ${after.done} 件）・初回の通知は一度だけ・ようこそ画面が開く`);
  } finally {
    if (b) await b.close();
    proc.kill();
    await new Promise((r) => (proc.exitCode !== null ? r() : proc.once('exit', r)));
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 片付けの失敗は無視 */ }
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
