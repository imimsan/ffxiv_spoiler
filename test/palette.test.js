// 色の切り替え（パステルのブルー / ピンク）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ext = path.join(__dirname, '../extension');
const read = (p) => fs.readFileSync(path.join(ext, p), 'utf8');
require('../extension/src/ui/palette.js');
const SF = globalThis.SF;

test('色は blue と pink の 2 つで、既定は blue', () => {
  assert.deepEqual(SF.PALETTES.map((p) => p.value), ['blue', 'pink']);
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
});

test('X 上の CSS: 色ごと・X のテーマごとの値がある', () => {
  const css = read('src/content/content.css');
  assert.match(css, /html\[data-sf-palette="pink"\] \{[^}]*--sf-pri-bg: #ffb8d2/);
  assert.match(css, /html\[data-sf-palette="pink"\]:is\(\[data-sf-theme="dim"\], \[data-sf-theme="dark"\]\) \{[^}]*--sf-accent: #ff8fbd/);
  assert.match(css, /html:is\(\[data-sf-theme="dim"\], \[data-sf-theme="dark"\]\) \{[^}]*--sf-accent: #8cc4ff/);
  // 主なボタン・選択時のアイコン・通知はパステルの色を使う
  for (const sel of ['.sf-btn.sf-primary', '.sf-sel-icon', '.sf-toast']) {
    const i = css.indexOf(sel + ' {');
    assert.ok(i >= 0, sel);
    assert.match(css.slice(i, css.indexOf('}', i)), /var\(--sf-pri-bg\)/, sel);
  }
  assert.match(read('src/content/content.js'), /html\.dataset\.sfPalette = /);
});
