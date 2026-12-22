// 色の切り替え（ライト・ダーク・パステルブルー・パステルピンク）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ext = path.join(__dirname, '../extension');
const read = (p) => fs.readFileSync(path.join(ext, p), 'utf8');
require('../extension/src/ui/palette.js');
const SF = globalThis.SF;

test('色はライト・ダーク・パステルブルー・パステルピンクの 4 つで、既定はパステルブルー', () => {
  assert.deepEqual(SF.PALETTES.map((p) => p.value), ['light', 'dark', 'blue', 'pink']);
  assert.deepEqual(SF.PALETTES.map((p) => p.label), ['ライト', 'ダーク', 'パステルブルー', 'パステルピンク']);
  assert.equal(SF.normalizePalette('light'), 'light');
  assert.equal(SF.normalizePalette('dark'), 'dark');
  assert.equal(SF.normalizePalette('pink'), 'pink');
  assert.equal(SF.normalizePalette('blue'), 'blue');
  assert.equal(SF.normalizePalette(undefined), 'blue');
  assert.equal(SF.normalizePalette('red'), 'blue');
});

test('ポップアップ・設定・ようこそが palette.js を <head> で読む', () => {
  for (const p of ['src/popup/popup.html', 'src/options/options.html', 'src/welcome/welcome.html']) {
    const html = read(p);
    const head = html.slice(0, html.indexOf('</head>'));
    assert.match(head, /<script src="\.\.\/ui\/palette\.js"><\/script>/, p);
  }
  assert.match(read('src/options/options.html'), /id="palette"/);
  assert.match(read('src/popup/popup.html'), /id="palette"/);
});

test('拡張機能の画面の CSS: ガラスのデザインの 4 色。パステルはいつも淡い色で、暗くなるのはダークだけ', () => {
  const css = read('src/ui/base.css');
  // ガラスのデザイン（2026-12-21）で決めた色。色ごとに情景の絵も持つ
  assert.match(css, /:root \{\s*color-scheme: light;[^}]*--img: url\(\/src\/ui\/img\/scene-blue\.webp\)[^}]*--base: #B6D8FB[^}]*--fg: #12305E/);
  assert.match(css, /html\[data-palette="pink"\] \{[^}]*--img: url\(\/src\/ui\/img\/scene-pink\.webp\)[^}]*--base: #FAC8D6[^}]*--fg: #4A1F3D/);
  for (const p of ['blue', 'pink', 'light', 'dark']) assert.ok(fs.existsSync(path.join(ext, `src/ui/img/scene-${p}.webp`)), `情景の絵 ${p}`);
  // パソコンのダークモードには合わせない
  for (const f of ['src/ui/base.css', 'src/ui/page.css', 'src/popup/popup.css', 'src/welcome/welcome.css']) {
    assert.doesNotMatch(read(f), /prefers-color-scheme/, f);
  }
  // ライト・ダークはパソコンの設定に関係なく固定する
  const light = css.lastIndexOf('html[data-palette="light"] {');
  const darkFixed = css.lastIndexOf('html[data-palette="dark"] {');
  assert.match(css.slice(light, css.indexOf('}', light)), /color-scheme: light;[^}]*--base: #E4E9F3[^}]*--fg: #1B2340/);
  assert.match(css.slice(darkFixed, css.indexOf('}', darkFixed)), /color-scheme: dark;[^}]*--base: #141833[^}]*--fg: #FFFFFF/);
  // 書体は同梱したものだけ（外のサーバーから読まない）
  for (const f of ['src/ui/base.css', 'src/ui/page.css', 'src/popup/popup.css', 'src/welcome/welcome.css']) {
    assert.doesNotMatch(read(f), /url\(\s*["']?https?:/, f);
  }
  for (const f of ['inter.woff2', 'zenkaku-400.woff2', 'zenkaku-500.woff2', 'zenkaku-700.woff2']) assert.ok(fs.existsSync(path.join(ext, 'src/ui/fonts', f)), f);
  // 動きを減らす設定の人には、雨を止める
  assert.match(read('src/popup/popup.css'), /prefers-reduced-motion: reduce\) \{[^}]*\.rain line \{ animation: none; \}/);
});

test('X 上の CSS: 色ごとの値があり、X のテーマには合わせない（2026-12-20 の決定）', () => {
  const css = read('src/content/content.css');
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // どの色も、自分の面の色と文字の色を持つ（X の白い文字を受け継がない）
  assert.match(css, /html \{[^}]*--sf-fg: #12305e[^}]*--sf-base: #d2e7fd[^}]*--sf-pri-bg: #12305e/);
  assert.match(css, /html\[data-sf-palette="pink"\] \{[^}]*--sf-fg: #4a1f3d[^}]*--sf-base: #fcdde6[^}]*--sf-pri-bg: #4a1f3d/);
  // ライトはいつも明るく、ダークはいつも暗い（X のテーマで地の色を変えない。変えるのは傘のボタンの色だけ）
  assert.match(css, /html\[data-sf-palette="light"\] \{[^}]*--sf-fg: #1b2340[^}]*--sf-base: #eef1f8/);
  assert.match(css, /html\[data-sf-palette="dark"\] \{[^}]*--sf-fg: #ffffff[^}]*--sf-base: #1b1e3c/);
  assert.doesNotMatch(noComments, /data-sf-theme[^{]*\{[^}]*--sf-(base|glass|fg|cover-bg):/);
  // 面は透かさない: ガラスの面には、下に敷く色（--sf-base）を必ず重ねる（X が白でも黒でも同じに見える。読みやすさの試験もこの色で測る）
  for (const sel of ['\n.sf-ph {', '.sf-mediabar,\n.sf-revealbar {', '\n.sf-compose {']) {
    const i = css.indexOf(sel);
    assert.ok(i >= 0, sel);
    assert.match(css.slice(i, css.indexOf('}', i)), /background: var\(--sf-glass\) var\(--sf-base\);/, sel);
  }
  // 主なボタン・選択時のアイコン・通知は、色ごとの濃い色を使う
  for (const sel of ['.sf-btn.sf-primary', '.sf-sel-icon', '.sf-toast']) {
    const want = sel === '.sf-btn.sf-primary' ? /var\(--sf-pri-bg\)/ : /var\(--sf-chip-bg\)/;
    const i = css.indexOf(sel + ' {');
    assert.ok(i >= 0, sel);
    assert.match(css.slice(i, css.indexOf('}', i)), want, sel);
  }
  // X の上では、すりガラス・ぼかしを使わない（重くなる。spoiler-filter の守り）。試験が色を読めるよう color-mix も使わない
  assert.doesNotMatch(noComments, /backdrop-filter/, 'すりガラス（重い）を使わない');
  assert.doesNotMatch(noComments, /[^-]filter\s*:/, 'ぼかしなどの filter を使わない');
  assert.doesNotMatch(noComments, /color-mix\(/);
  // 書体や画像のファイルを X のページに読み込まない。CSS に直接書いた線画（data:）だけ。線画の中からも、外のものを指さない
  assert.doesNotMatch(noComments.replace(/url\("data:[^"]*"\)/g, ''), /@font-face|url\(/, 'ファイルを読み込まない');
  const drawings = noComments.match(/url\("data:[^"]*"\)/g).join('\n').replaceAll('http://www.w3.org/2000/svg', '');
  assert.doesNotMatch(drawings, /https?:|href|%3Cimage|%3Cscript|%3Cstyle|%3CforeignObject/i, '線画は図形だけ');
  assert.match(read('src/content/content.js'), /\['light', 'dark', 'blue', 'pink'\]\.includes\(palette\)/);
});

test('X 上: 「5 秒だけ見る」などの帯は、横並びの投稿の中でも下の 1 行に置く', () => {
  const css = read('src/content/content.css');
  assert.match(css, /\[data-sf-done\]\[data-sf-bar\] \{\s*flex-wrap: wrap;/);
  assert.doesNotMatch(css, /:has\(/, ':has() は重くなるので使わない');
  const i = css.indexOf('.sf-mediabar,\n.sf-revealbar {');
  const block = css.slice(i, css.indexOf('}', i));
  assert.match(block, /flex: 0 0 calc\(100% - 87px\)/);
  assert.match(block, /margin: 0 16px 12px 72px/);
});

test('画像・動画の「傘のカバー」: 色ごとに自分の色を持ち、ぼかし・画像ファイル・動きを使わない。ガラスの面（グラデーションだけ）', () => {
  const css = read('src/content/content.css');
  const noComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const block = noComments(css.slice(css.indexOf('/* ---------- 画像・動画の「傘のカバー」'), css.indexOf('.sf-mediabar,')));
  const js = noComments(read('src/content/content.js'));
  for (const p of ['pink', 'light', 'dark']) assert.match(css, new RegExp(`html\\[data-sf-palette="${p}"\\] \\{[^}]*--sf-cover-bg: linear-gradient\\([^;]*\\) #[0-9a-f]{6};`), p);
  assert.match(css, /^html \{[^}]*--sf-cover-bg: linear-gradient\(160deg, #e9f3fe 0%, #d2e7fd 100%\) #d2e7fd;/m, 'パステルブルーは案内と同じ面');
  assert.doesNotMatch(css, /radial-gradient|data-sf-cover="lines"/, '水玉・斜線の模様は使わない（2026-12-21 にガラスの面に決定）');
  assert.match(block, /visibility: hidden !important/, '元の画像は描かない');
  assert.match(block, /content: "ネタバレの可能性"/);
  for (const src of [block, js]) {
    assert.doesNotMatch(src, /backdrop-filter/, 'すりガラス（重い）を使わない');
    assert.doesNotMatch(src, /filter: blur/, 'ぼかし（遅い PC で重い）を使わない');
    assert.doesNotMatch(src, /animation|transition/);
  }
  assert.doesNotMatch(block, /url\((?!"data:)/, '画像ファイルを読まない');
});

// 隠れて見えない面も、塗る手間は同じだけかかる。GPU の効かない遅い PC で、カバーが並ぶ画面の描けるコマが 1 割以上減っていた
test('X 上: 見えない面は塗らない（眺めの絵の裏の空・画像の案内の下の模様と印）', () => {
  const css = read('src/content/content.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const js = read('src/content/content.js');
  // カバーと帯は、眺めの絵が面いっぱいに広がる。裏に、もう 1 枚の空を敷かない
  const glass = css.match(/--sf-glass: [^;]*var\(--sf-view\)[^;]*;/g);
  assert.equal(glass.length, 2);
  for (const g of glass) {
    assert.match(g, /cover\)? no-repeat;$/, g);
    assert.doesNotMatch(g, /--sf-sky/, g);
  }
  // 画像の案内の下は 1 色だけ（案内が外れても枠が空にならない）。印と文字は描かない
  assert.match(js, /\[data-sf-host\] :is\(\$\{sel\.media\}\)\)::before \{ background: var\(--sf-base\) !important; box-shadow: none !important; \}/);
  assert.match(js, /\[data-sf-host\] :is\(\$\{sel\.media\}\)\)::after \{ visibility: hidden !important; \}/);
});

test('画像・動画のカバーの CSS は、同梱（content.css）と、遠隔設定の目印に当てる分（content.js）で同じ', () => {
  const css = read('src/content/content.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const js = read('src/content/content.js');
  const flat = (t) => t.replace(/\s+/g, ' ').split(';').map((x) => x.trim()).filter(Boolean);
  // 同梱のほうの、画像の枠（:is(…)）のうしろの形ごとに中身を取り出す
  const bundled = (tail) => {
    const at = css.indexOf(tail);
    assert.ok(at > 0, `content.css に ${tail} がある`);
    return flat(css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at)));
  };
  const dynamic = (tail) => {
    const m = new RegExp('`[^`\\n]*:is\\(\\$\\{sel\\.media\\}\\)' + tail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{ ([^`]*?) \\}`').exec(js);
    assert.ok(m, `content.js に ${tail} がある`);
    return flat(m[1]);
  };
  const media = '[data-testid="card.layoutSmall.media"])';
  assert.deepEqual(dynamic(' > :not(.sf-mcover)'), bundled(`${media} > :not(.sf-mcover)`));
  assert.deepEqual(dynamic('::before'), bundled(`${media}::before`));
  assert.deepEqual(dynamic('::after'), bundled(`${media}::after`));
});
