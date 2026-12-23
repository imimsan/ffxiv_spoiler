// 傘のアイコンを書き出す。四角いタイルにはせず、傘だけを透明な地に置く
// （ストアは X のカード用に透明な所を白く塗るので、角の丸いタイルだと四隅に白い角が出る）。
//   icon*.png     … 布に夜の山と月が見える、開いた傘（守っているとき・ストアや拡張機能の一覧）
//   icon-off*.png … 灰色の閉じた傘（オフ・一時停止・停止中のツールバー。background.js の drawIcon が切り替える）
//   site/umbrella.svg … 登録サイトのタブの印（開いた傘と同じ絵）
// 使い方: node tools/build-icons.js（Playwright が必要）
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const DOME = 'M32 9A26 26 0 0 0 6 36Q11 31 18 36Q25 30 32 36Q39 30 46 36Q53 31 58 36A26 26 0 0 0 32 9Z';
const SHAFT = 'M32 33V52a5.5 5.5 0 0 0 11 0M32 9V5';
const SHUT = 'M32 8C37 17 41 30 42 43Q37 39.5 32 43Q27 39.5 22 43C23 30 27 17 32 8Z';
const SHUT_SHAFT = 'M32 40V54a5 5 0 0 0 10 0M32 9V4';

// 16px は線を太くし、山と傾きを省く。まわりの白いふちは、暗いツールバーでも形が見えるように
const pen = (size) => (size <= 16 ? { line: 6.4, edge: 2.6, tilt: 0 } : { line: 4.6, edge: 2.2, tilt: -10 });
// ストアに出る 128 は、絵を 96×96 ほどに収めて、まわりを空ける（Chrome ウェブストアの画像の決まり）
const box = (size) => (size === 128 ? '-6 -6 76 76' : '1 1 62 62');
const outline = (cloth, shaft, p) =>
  `<path d="${shaft}" fill="none" stroke="#fff" stroke-width="${p.line + p.edge * 2}" stroke-linecap="round"/><path d="${cloth}" fill="#fff" stroke="#fff" stroke-width="${p.edge * 2}" stroke-linejoin="round"/>`;
const svg = (size, inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box(size)}" width="${size}" height="${size}"><g transform="rotate(${pen(size).tilt} 32 32)">${inner}</g></svg>`;

function open(size) {
  const p = pen(size);
  const small = size <= 16;
  const land = small
    ? '<path d="M2 36L20 27L32 34L46 28L62 36V42H2Z" fill="#2b3388"/>'
    : '<path d="M2 35L15 24L23 31L33 23L46 33L52 29L62 35V40H2Z" fill="#454199"/><path d="M2 38L20 31L32 35.5L46 31L62 37V42H2Z" fill="#232b78"/>';
  return svg(
    size,
    `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${small ? '#2f3aa0' : '#1c2468'}"/><stop offset=".45" stop-color="#6a5cc6"/><stop offset=".78" stop-color="#f08a86"/><stop offset="1" stop-color="#ffc47c"/></linearGradient><clipPath id="dome"><path d="${DOME}"/></clipPath></defs>` +
      outline(DOME, SHAFT, p) +
      `<path d="${SHAFT}" fill="none" stroke="#232b78" stroke-width="${p.line}" stroke-linecap="round"/>` +
      `<g clip-path="url(#dome)"><rect x="4" y="6" width="56" height="32" fill="url(#sky)"/><circle cx="41" cy="19" r="${small ? 5.4 : size <= 32 ? 4.8 : 4}" fill="#fff3d6"/>${land}</g>`
  );
}
function shut(size) {
  const p = pen(size);
  return svg(
    size,
    outline(SHUT, SHUT_SHAFT, p) +
      `<path d="${SHUT_SHAFT}" fill="none" stroke="#5d6675" stroke-width="${p.line}" stroke-linecap="round"/><path d="${SHUT}" fill="#8a94a3"/><path d="M32 8C37 17 41 30 42 43Q37 39.5 32 43Z" fill="#717b8b"/>`
  );
}

// オフの印はツールバーでしか使わないので 128 は作らない
const SETS = [
  { name: 'icon', draw: open, sizes: [16, 32, 48, 128] },
  { name: 'icon-off', draw: shut, sizes: [16, 32, 48] },
];

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const set of SETS) {
    for (const size of set.sizes) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(`<html><body style="margin:0;background:transparent"><style>svg{display:block}</style>${set.draw(size)}</body></html>`);
      await page.screenshot({ path: path.join(__dirname, `../extension/icons/${set.name}${size}.png`), omitBackground: true });
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(__dirname, '../site/umbrella.svg'), open(32) + '\n');
  console.log('extension/icons と site/umbrella.svg を書き出しました');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
