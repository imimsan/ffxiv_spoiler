// 傘のアイコンを PNG に書き出す。16px でも傘に見えるよう、形は単純にしてある。
//   icon*.png     … 青地に開いた白い傘（守っているとき・ストアや拡張機能の一覧）
//   icon-off*.png … 灰色地に閉じた白い傘（オフ・一時停止・停止中のツールバー。background.js の drawIcon が切り替える）
// 使い方: node tools/build-icons.js（Playwright が必要）
const path = require('node:path');
const { chromium } = require('playwright');

// 24x24 の傘（content.js・welcome.html の UMBRELLA と同じ形）
const UMBRELLA =
  'M11 1.5h2v1.6c4.9.5 8.6 4.3 9 8.9-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0-.6-.5-1.3-.7-2.2-.7V19a3 3 0 0 1-6 0v-.5h2v.5a1 1 0 0 0 2 0v-7.7c-.9 0-1.6.2-2.2.7-1-.9-2.4-.9-3.4 0-1-.9-2.4-.9-3.4 0 .4-4.6 4.1-8.4 9-8.9V1.5z';

// 同じ傘を閉じた形
const UMBRELLA_SHUT =
  'M11 1h2v1.6c1.8 3.2 3.2 7 3.8 11.2-.9-.6-1.7-.6-2.4 0-.4.4-.9.7-1.4.8V19a3 3 0 0 1-6 0v-.5h2v.5a1 1 0 0 0 2 0v-4.4c-.5-.1-1-.4-1.4-.8-.7-.6-1.5-.6-2.4 0C7.8 9.6 9.2 5.8 11 2.6V1z';

// 出すもの。オフの印はツールバーでしか使わないので 128 は作らない
const SETS = [
  { name: 'icon', path: UMBRELLA, bg: 'linear-gradient(160deg,#2ba6f5,#1083d6)', sizes: [16, 32, 48, 128] },
  { name: 'icon-off', path: UMBRELLA_SHUT, bg: 'linear-gradient(160deg,#9aa5b1,#6d7986)', sizes: [16, 32, 48] },
];

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const set of SETS) {
    for (const size of set.sizes) {
      // 小さいサイズほど余白を減らして傘を大きく描く
      const pad = size <= 16 ? 0.06 : size <= 32 ? 0.1 : 0.16;
      // ストアに出る 128 は、絵を 96×96 に収め、まわりの 16px を透明に空ける（Chrome ウェブストアの画像の決まり）
      const box = size === 128 ? 96 : size;
      const radius = box * 0.22;
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(`<html><body style="margin:0;background:transparent">
      <div style="width:${box}px;height:${box}px;margin:${(size - box) / 2}px;border-radius:${radius}px;background:${set.bg};display:grid;place-items:center">
        <svg viewBox="0 0 24 24" width="${box * (1 - pad * 2)}" height="${box * (1 - pad * 2)}"><path fill="#fff" d="${set.path}"/></svg>
      </div></body></html>`);
      await page.screenshot({ path: path.join(__dirname, `../extension/icons/${set.name}${size}.png`), omitBackground: true });
    }
  }
  await browser.close();
  console.log('extension/icons を書き出しました');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
