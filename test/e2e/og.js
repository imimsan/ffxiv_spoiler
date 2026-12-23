// リンクの見本（og:image 1200x630）と、ホーム画面・タブ用の印を作る: `node test/e2e/og.js`
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');
const A = require('./art.js');
const OUT = path.join(__dirname, '../../site/img');

const og = ({ scene, fg, chip, l1, l2, sub, art, pos, fs = 88 }) => `<!doctype html><meta charset="utf-8"><style>${A.BASE}
  body{width:1200px;height:630px;position:relative;color:${fg};background:url(${A.SCENES[scene]}) ${pos}/cover}
  .veil{position:absolute;inset:0;background:${scene === 'dark' ? 'linear-gradient(90deg,rgba(11,15,42,.72),rgba(11,15,42,.12) 72%)' : 'linear-gradient(90deg,rgba(255,255,255,.62),rgba(255,255,255,.05) 72%)'}}
  .copy{position:absolute;left:72px;top:74px;bottom:122px;/* 左下には、X がページの題名を重ねる */display:flex;flex-direction:column}
  .chip{align-self:flex-start;display:flex;align-items:center;gap:12px;font-size:25px;font-weight:600;letter-spacing:.04em;padding:11px 24px;border-radius:99px;border:1.5px solid ${scene === 'dark' ? 'rgba(255,255,255,.4)' : 'rgba(27,35,64,.3)'};background:${scene === 'dark' ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.55)'}}
  h1{font-size:${fs}px;line-height:1.24;font-weight:500;letter-spacing:.01em;margin-top:44px;white-space:nowrap}h1 b{font-weight:700}
  .by{margin-top:auto;display:flex;align-items:center;gap:16px;font-size:30px;font-weight:700}.by small{font-size:25px;font-weight:500;opacity:.86}
  .art{position:absolute;right:46px;top:96px}
  </style>${scene === 'dark' ? A.rain(1200, 630, 110) : ''}<div class="veil"></div><div class="art">${art}</div>
  <div class="copy"><span class="chip">${chip}</span><h1>${l1}<br>${l2}</h1><div class="by">${A.MARK(fg, 46)}<span>ネタバレよけ傘</span><small>${sub}</small></div></div>`;

// 登録ページ用: 言葉の粒でできた傘
function dotted(fill, size) {
  let c = '';
  const rows = 9;
  for (let i = 0; i < rows; i++) {
    const r = ((i + 0.75) / rows) * 0.93;
    const n = Math.max(1, Math.round(Math.PI * r * rows * 0.86));
    for (let k = 0; k < n; k++) {
      const a = Math.PI + (Math.PI * (k + 0.5)) / n;
      const y = 91 + Math.sin(a) * 74 * r;
      if (y <= 89.5) c += `<circle cx="${(85 + Math.cos(a) * 72 * r).toFixed(1)}" cy="${y.toFixed(1)}" r="${i === rows - 1 && k % 4 === 1 ? 2.2 : 2.7}" ${i >= rows - 2 && (k * 7) % 5 === 1 ? `fill="none" stroke="${fill}" stroke-width=".8"` : `fill="${fill}"`}/>`;
    }
  }
  return `<svg viewBox="0 0 170 150" width="${size}" style="transform:rotate(-6deg)"><g fill="rgba(255,255,255,.5)" stroke="${fill}" stroke-opacity=".35" stroke-width=".6">${A.PANELS.map((d) => `<path d="${d}"/>`).join('')}</g><path d="M85 14V5M85 98V134a8 8 0 0 0 16 0" fill="none" stroke="${fill}" stroke-width="3" stroke-linecap="round"/>${c}</svg>`;
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  const shoot = async (file, html, size, opt) => {
    await p.setViewportSize(size);
    await p.setContent(html);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(150);
    await p.screenshot({ path: path.join(OUT, file), ...opt });
    console.log(file, Math.round(fs.statSync(path.join(OUT, file)).size / 1024) + ' KB');
  };
  await shoot('og.jpg', og({
    scene: 'dark', fg: '#fff', pos: '50% 74%', chip: 'FF14 8.0 のネタバレ対策', l1: 'ネタバレの雨は、', l2: '<b>傘の外</b>で。',
    sub: 'X 用・Chrome / Edge・無料',
    art: `<div style="position:relative;width:440px;color:#fff">${A.umbrella({ size: 440 })}${A.tile(-34, -40, -22)}${A.tile(352, -10, 28, 4, 0.9)}${A.tile(400, 250, 64, 5, 0.6)}</div>`,
  }), { width: 1200, height: 630 }, { type: 'jpeg', quality: 86 });
  await shoot('og-register.jpg', og({
    scene: 'light', fg: '#1b2340', pos: '50% 60%', chip: 'クリアした人へ', l1: 'あなたの一語が、', l2: 'だれかの<b>傘</b>になる。',
    sub: 'FF14 8.0 のネタバレ語を登録する', fs: 78,
    art: `<div style="margin-top:20px">${dotted('#1b2340', 400)}</div>`,
  }), { width: 1200, height: 630 }, { type: 'jpeg', quality: 88 });
  // ホーム画面・タブの印（夜空に白い傘）
  await shoot('icon-180.png', `<!doctype html><style>body{margin:0;width:180px;height:180px;display:grid;place-items:center;background:radial-gradient(120% 120% at 80% 100%,#c9705e 0%,#6a5aa0 38%,#232a63 72%,#141833 100%)}</style>${A.MARK('#fff', 128)}`, { width: 180, height: 180 }, {});
  await b.close();
})();
