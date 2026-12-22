const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// ポップアップには、原因を探すための診断の数字（見つけた投稿・判定・本文…）を出さない（2026-12-20 決定）
// 画面の拡大（125 %・150 %）ではポップアップが 600px より低くなり、絶対位置の知らせは、下に切れて見えなかった
test('押した結果の知らせは、拡大していても見えている窓の中に出す', () => {
  const css = fs.readFileSync(path.join(__dirname, '../extension/src/popup/popup.css'), 'utf8');
  assert.match(css.slice(css.indexOf('.toast {')), /^\.toast \{[^}]*position: fixed;/);
});

test('ポップアップに診断の行を出さない', () => {
  const js = fs.readFileSync(path.join(__dirname, '../extension/src/popup/popup.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '../extension/src/popup/popup.html'), 'utf8');
  for (const src of [js, html]) {
    assert.doesNotMatch(src, /tab-diag|見つけた投稿 \$\{/);
  }
});
