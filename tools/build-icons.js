// 傘のアイコン（青地に白い傘）を PNG に書き出す。16px でも傘に見えるよう、形は単純にしてある。
// 使い方: node tools/build-icons.js（Playwright が必要）
const path = require('node:path');
const { chromium } = require('playwright');

// 24x24 の傘（content.js・welcome.html の UMBRELLA と同じ形）
const UMBRELLA =
  'M11 1.5h2v1.6c4.9.5 8.6 4.3 9 8.9-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0-.6-.5-1.3-.7-2.2-.7V19a3 3 0 0 1-6 0v-.5h2v.5a1 1 0 0 0 2 0v-7.7c-.9 0-1.6.2-2.2.7-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0 .4-4.6 4.1-8.4 9-8.9V1.5z';

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const size of [16, 32, 48, 128]) {
    // 小さいサイズほど余白を減らして傘を大きく描く
    const pad = size <= 16 ? 0.06 : size <= 32 ? 0.1 : 0.16;
    const radius = size * 0.22;
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">
      <div style="width:${size}px;height:${size}px;border-radius:${radius}px;background:linear-gradient(160deg,#2ba6f5,#1083d6);display:grid;place-items:center">
        <svg viewBox="0 0 24 24" width="${size * (1 - pad * 2)}" height="${size * (1 - pad * 2)}"><path fill="#fff" d="${UMBRELLA}"/></svg>
      </div></body></html>`);
    await page.screenshot({ path: path.join(__dirname, `../extension/icons/icon${size}.png`), omitBackground: true });
  }
  await browser.close();
  console.log('extension/icons を書き出しました');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
