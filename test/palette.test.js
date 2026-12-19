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

test('拡張機能の画面の CSS: パステルはいつも淡い色で、暗くなるのはダークだけ', () => {
  const css = read('src/ui/base.css');
  // 決めた色（パステルブルー: 背景 #EAF6FF・パネル #FFFFFF・ボタン #9AD4F5・文字 #1B3A5C）
  assert.match(css, /:root \{\s*color-scheme: light;[^}]*--bg: #ffffff[^}]*--card: #eaf6ff[^}]*--fg: #1b3a5c[^}]*--pri-bg: #9ad4f5/);
  // パステルピンク: 背景 #FFF0F5・ボタン #F7B6CC・文字 #5A2A3C
  assert.match(css, /html\[data-palette="pink"\] \{[^}]*--card: #fff0f5[^}]*--fg: #5a2a3c[^}]*--pri-bg: #f7b6cc/);
  // パソコンのダークモードには合わせない
  for (const f of ['src/ui/base.css', 'src/ui/page.css', 'src/popup/popup.css', 'src/welcome/welcome.css']) {
    assert.doesNotMatch(read(f), /prefers-color-scheme/, f);
  }
  // ライト・ダークはパソコンの設定に関係なく固定する（ダークの指定より後ろに置く）
  const light = css.lastIndexOf('html[data-palette="light"] {');
  const darkFixed = css.lastIndexOf('html[data-palette="dark"] {');
  assert.match(css.slice(light, css.indexOf('}', light)), /color-scheme: light;[^}]*--bg: #ffffff/);
  assert.match(css.slice(darkFixed, css.indexOf('}', darkFixed)), /color-scheme: dark;[^}]*--bg: #000000/);
});

test('X 上の CSS: 色ごと・X のテーマごとの値がある', () => {
  const css = read('src/content/content.css');
  // パステル: X が暗くても自分の背景と文字の色を持つ（帯 #D6ECFA / #FBDDE7）
  assert.match(css, /html \{[^}]*--sf-fg: #1b3a5c[^}]*--sf-pri-bg: #9ad4f5[^}]*--sf-tint: #d6ecfa/);
  assert.match(css, /html\[data-sf-palette="pink"\] \{[^}]*--sf-fg: #5a2a3c[^}]*--sf-pri-bg: #f7b6cc[^}]*--sf-tint: #fbdde7/);
  // X が暗いテーマのとき地の色を暗くするのはライト・ダークだけ（パステルは淡いまま）
  assert.match(css, /html\[data-sf-theme="dim"\]:is\(\[data-sf-palette="light"\], \[data-sf-palette="dark"\]\) \{[^}]*--sf-pop-bg: #15202b/);
  assert.match(css, /html\[data-sf-theme="dark"\]:is\(\[data-sf-palette="light"\], \[data-sf-palette="dark"\]\) \{[^}]*--sf-pop-bg: #000000/);
  assert.doesNotMatch(css, /html\[data-sf-theme="(dim|dark)"\] \{/);
  // 主なボタン・選択時のアイコン・通知はパステルの色を使う
  for (const sel of ['.sf-btn.sf-primary', '.sf-sel-icon', '.sf-toast']) {
    const want = sel === '.sf-btn.sf-primary' ? /var\(--sf-pri-bg\)/ : /var\(--sf-chip-bg\)/;
    const i = css.indexOf(sel + ' {');
    assert.ok(i >= 0, sel);
    assert.match(css.slice(i, css.indexOf('}', i)), want, sel);
  }
  // ライト・ダークは元の青。X の背景には合わせたまま
  assert.match(css, /html:is\(\[data-sf-palette="light"\], \[data-sf-palette="dark"\]\) \{[^}]*--sf-accent: #1d9bf0/);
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

test('画像・動画の「傘のカバー」: 色ごとに自分の色を持ち、ぼかし・画像ファイル・動きを使わない。模様は水玉（既定）と斜線', () => {
  const css = read('src/content/content.css');
  const noComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const block = noComments(css.slice(css.indexOf('/* ---------- 画像・動画の「傘のカバー」'), css.indexOf('.sf-mediabar,')));
  const js = noComments(read('src/content/content.js'));
  for (const p of ['pink', 'light', 'dark']) assert.match(block, new RegExp(`html\\[data-sf-palette="${p}"\\] \\{[^}]*--sf-cover-bg:`), p);
  assert.match(block, /^html \{[^}]*--sf-cover-bg: #d6ecfa;/m, 'パステルブルーは帯と同じ色');
  assert.match(block, /--sf-cover-pattern: radial-gradient/, '水玉が既定');
  assert.match(block, /html\[data-sf-cover="lines"\] \{\s*--sf-cover-pattern: repeating-linear-gradient/, '斜線');
  assert.match(block, /visibility: hidden !important/, '元の画像は描かない');
  assert.match(block, /content: "ネタバレの可能性"/);
  for (const src of [block, js]) {
    assert.doesNotMatch(src, /backdrop-filter/, 'すりガラス（重い）を使わない');
    assert.doesNotMatch(src.replace(/filter: blur\(16px\) !important; pointer-events: none !important;/, ''), /filter: blur/);
    assert.doesNotMatch(src, /animation|transition/);
  }
  assert.doesNotMatch(block, /url\((?!"data:)/, '画像ファイルを読まない');
});
