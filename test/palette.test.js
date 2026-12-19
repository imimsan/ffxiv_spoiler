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

test('拡張機能の画面の CSS: ピンクの色をライトとダークの両方で持つ', () => {
  const css = read('src/ui/base.css');
  assert.match(css, /html\[data-palette="pink"\] \{[^}]*--pri-bg: #ffb8d2/);
  const dark = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'));
  assert.match(dark, /html\[data-palette="pink"\] \{[^}]*--accent: #ff8fbd/);
  assert.match(css, /:root \{[^}]*--pri-bg: #a9d4ff/);
  // ライト・ダークはパソコンの設定に関係なく固定する（ダークの指定より後ろに置く）
  const light = css.lastIndexOf('html[data-palette="light"] {');
  const darkFixed = css.lastIndexOf('html[data-palette="dark"] {');
  assert.ok(light > css.indexOf('@media (prefers-color-scheme: dark)'));
  assert.match(css.slice(light, css.indexOf('}', light)), /color-scheme: light;[^}]*--bg: #ffffff/);
  assert.match(css.slice(darkFixed, css.indexOf('}', darkFixed)), /color-scheme: dark;[^}]*--bg: #000000/);
});

test('X 上の CSS: 色ごと・X のテーマごとの値がある', () => {
  const css = read('src/content/content.css');
  assert.match(css, /html\[data-sf-palette="pink"\] \{[^}]*--sf-pri-bg: #ffb8d2/);
  assert.match(css, /html\[data-sf-palette="pink"\]:is\(\[data-sf-theme="dim"\], \[data-sf-theme="dark"\]\) \{[^}]*--sf-accent: #ff8fbd/);
  assert.match(css, /html:is\(\[data-sf-theme="dim"\], \[data-sf-theme="dark"\]\) \{[^}]*--sf-accent: #8cc4ff/);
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
