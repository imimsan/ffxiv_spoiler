// 非機能: 画面の速さと大きさ。
//   - ポップアップ: 開いてから状態が出そろうまで 150ms 以内（10 回の中央値）
//   - 設定ページ: 300ms 以内（10 回の中央値）
//   - 登録サイト: どのページも、HTML・CSS・JS の合計が 100KB 以内（フォント・写真を除く）
//   - 提出用 zip: 800KB 以内（ガラスのデザインで、情景の絵 4 枚と書体 4 つを同梱した。2026-12-21。それまでは 300KB）
//   node test/nonfunc/speed.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { launch } = require('../e2e/harness.js');

const ROOT = path.join(__dirname, '../..');
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const results = [];
function check(name, value, limit, unit) {
  const ok = value <= limit;
  results.push(ok);
  console.log(`${ok ? '○' : '×'} ${name}: ${value.toFixed(1)}${unit}（予算 ${limit}${unit} まで）`);
}

(async () => {
  const h = await launch();
  try {
    for (const [name, file, limit] of [
      ['ポップアップが出そろうまで', 'popup/popup.html', 150],
      ['設定ページが出そろうまで', 'options/options.html', 300],
    ]) {
      const times = [];
      for (let i = 0; i < 11; i++) {
        const p = await h.ctx.newPage();
        await p.goto(`chrome-extension://${h.extId}/src/${file}`);
        const t = await p.waitForFunction(() => {
          const m = performance.getEntriesByName('sf-ready')[0];
          return m && m.startTime;
        });
        if (i > 0) times.push(await t.jsonValue()); // 1 回目は拡張機能の起動を含むので除く
        await p.close();
      }
      check(`${name}（中央値）`, median(times), limit, 'ms');
    }
  } finally {
    await h.ctx.close();
  }

  // 登録サイトの重さ（転送は gzip 相当で数える）
  const site = path.join(ROOT, 'site');
  for (const page of ['index.html', 'register.html', 'guide.html']) {
    const html = fs.readFileSync(path.join(site, page), 'utf8');
    const assets = [page, ...[...html.matchAll(/(?:src|href)="([^"#:]+\.(?:js|css))"/g)].map((m) => m[1])];
    const bytes = [...new Set(assets)].reduce((n, f) => n + zlib.gzipSync(fs.readFileSync(path.join(site, f))).length, 0);
    check(`サイト ${page} の HTML・CSS・JS（gzip）`, bytes / 1024, 100, 'KB');
  }

  // 提出用 zip
  execFileSync('node', [path.join(ROOT, 'tools/build-zip.mjs')], { stdio: 'ignore' });
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/manifest.json'), 'utf8')).version;
  check('提出用 zip', fs.statSync(path.join(ROOT, `dist/spoiler-umbrella-${version}.zip`)).size / 1024, 800, 'KB');

  if (results.includes(false)) process.exit(1);
  console.log('OK: 速さと大きさ');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
