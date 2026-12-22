// ストアの画像とリンクの見本（og:image）で使い回す絵。サイトと同じ景色・書体・傘で作る
const fs = require('node:fs');
const path = require('node:path');
const SITE = path.join(__dirname, '../../site');
const b64 = (f, type) => `data:${type};base64,` + fs.readFileSync(path.join(SITE, f)).toString('base64');

const FONTS = [
  ['Inter', 'fonts/inter.woff2', '200 600'],
  ['Zen', 'fonts/zenkaku-400.woff2', '400'],
  ['Zen', 'fonts/zenkaku-500.woff2', '500'],
  ['Zen', 'fonts/zenkaku-700.woff2', '700'],
]
  .map(([n, f, w]) => `@font-face{font-family:"${n}";src:url("${b64(f, 'font/woff2')}") format("woff2");font-weight:${w}}`)
  .join('');
const SCENES = Object.fromEntries(['dark', 'light', 'blue', 'pink'].map((s) => [s, b64(`img/scene-${s}.webp`, 'image/webp')]));

const PANELS = [
  'M85 14 A74 74 0 0 0 11 98 Q25.8 89 40.6 98 A44.4 74 0 0 1 85 14 Z',
  'M85 14 A44.4 74 0 0 0 40.6 98 Q55.4 89 70.2 98 A14.8 74 0 0 1 85 14 Z',
  'M85 14 A14.8 74 0 0 0 70.2 98 Q85 89 99.8 98 A14.8 74 0 0 0 85 14 Z',
  'M85 14 A14.8 74 0 0 1 99.8 98 Q114.6 89 129.4 98 A44.4 74 0 0 0 85 14 Z',
  'M85 14 A44.4 74 0 0 1 129.4 98 Q144.2 89 159 98 A74 74 0 0 0 85 14 Z',
];
// 開いた傘。glow は暗い景色の上で光らせる
function umbrella({ fill = '#fff', line = 'rgba(20,24,54,.5)', size = 420, tilt = -8, glow = true } = {}) {
  return `<svg class="umb" viewBox="0 0 170 150" width="${size}" style="transform:rotate(${tilt}deg);${glow ? 'filter:drop-shadow(0 0 26px rgba(196,206,255,.55))' : 'filter:drop-shadow(0 18px 24px rgba(40,60,120,.25))'}">
    <g fill="${fill}" stroke="${line}" stroke-width="1" stroke-linejoin="round">${PANELS.map((d) => `<path d="${d}"/>`).join('')}</g>
    <path d="M85 14V5M85 98V134a8 8 0 0 0 16 0" fill="none" stroke="${fill}" stroke-width="3" stroke-linecap="round"/></svg>`;
}
// 小さな傘の印
const MARK = (c = 'currentColor', s = 28) =>
  `<svg viewBox="0 0 24 24" width="${s}" height="${s}"><path d="M2.5 12.5a9.5 9.5 0 0 1 19 0q-2.4-1.9-4.75 0-2.4-1.9-4.75 0-2.4-1.9-4.75 0-2.4-1.9-4.75 0z" fill="${c}"/><path d="M12 12.5V19a2 2 0 0 0 4 0M12 1.8V3" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/></svg>`;

// いつも同じ絵になる乱数
function rng(seed) {
  let a = seed;
  return () => ((a = (a * 1664525 + 1013904223) % 4294967296) / 4294967296);
}
function rain(w, h, n = 90, color = 'rgba(255,255,255,.3)', seed = 7) {
  const r = rng(seed);
  let d = '';
  for (let i = 0; i < n; i++) {
    const x = r() * w * 1.05;
    const y = r() * h;
    const l = 14 + r() * 22;
    d += `M${x.toFixed(1)} ${y.toFixed(1)}l${(-l * 0.18).toFixed(1)} ${l.toFixed(1)}`;
  }
  return `<svg class="rain" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${d}" stroke="${color}" stroke-width="1.3" stroke-linecap="round" fill="none"/></svg>`;
}
// 伏せ字になった言葉の札
const tile = (x, y, rot, n = 5, o = 1, dark = true) =>
  `<span class="tile" style="left:${x}px;top:${y}px;transform:rotate(${rot}deg);opacity:${o};background:${dark ? 'rgba(255,255,255,.2)' : 'rgba(255,255,255,.75)'}">${'<i></i>'.repeat(n)}</span>`;

const BASE = `${FONTS}*{box-sizing:border-box;margin:0}body{overflow:hidden;font-family:"Inter","Zen",sans-serif;-webkit-font-smoothing:antialiased}
  .rain{position:absolute;inset:0}.tile{position:absolute;display:flex;gap:7px;padding:9px 16px;border-radius:99px;border:1px solid rgba(255,255,255,.4)}
  .tile i{width:8px;height:8px;border-radius:50%;background:currentColor}`;

module.exports = { FONTS, SCENES, BASE, umbrella, MARK, rain, tile, rng, PANELS };
