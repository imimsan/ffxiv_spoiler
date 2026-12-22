// 隠した投稿のカバーと、開いたあとの帯に出す言葉（extension/src/content/texts.js）。
//   - 理由は、作る側の呼び名（確定語・関連語・FF14 勢）ではなく、何が起きたかを言う文で出す（2026-12-20 決定）
//   - 語そのものは出さない（仕様 2.8）
//   - カバーが 1 段に収まる長さにする（2 段になると、続けて隠れたときにタイムラインが長くなる）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SF = require('./load-shared.js');
require('../extension/src/content/texts.js');

const T = SF.TEXT;
// 全角を 1、半角を 0.6 として数える（だいたいの幅）
const width = (s) => [...s].reduce((n, c) => n + (/[\x20-\x7e]/.test(c) ? 0.6 : 1), 0);

test('カバーの理由: どの理由にも文があり、1 段に収まる', () => {
  const need = Object.values(SF.REASON).filter((r) => r !== SF.REASON.MEDIA_ALL); // すべての画像を隠す設定は、画像のカバーだけ
  for (const r of [...need, 'failsafe']) {
    const s = T.cover.reason[r];
    assert.ok(s, `理由「${r}」の文がある`);
    assert.ok(width(s) <= 17, `「${s}」は長すぎる（${width(s)}）`);
  }
  for (const r of [SF.REASON.MEDIA_ALL, SF.REASON.AUTHOR]) assert.ok(T.media.reason[r], `画像のカバーの理由「${r}」`);
  for (const r of Object.values(SF.REASON)) assert.ok(T.opened.why[r], `開いたあとの理由「${r}」`);
  // 「クリアしたら読む」に控えるのは、丸ごと隠した投稿だけ（自分で隠したものは控えない）
  for (const r of need.filter((r) => r !== SF.REASON.MANUAL)) assert.ok(T.later[r], `「クリアしたら読む」の理由「${r}」`);
});

test('画面の言葉: 強さは呼び名で、パソコンは「このパソコン」と言う', () => {
  // 利用者が目にするファイルから、コメントを除いて探す
  const src = path.join(__dirname, '..', 'extension/src');
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => /\.(js|html)$/.test(f) && !f.startsWith('data'));
  assert.ok(files.length > 15);
  for (const f of files) {
    const s = fs.readFileSync(path.join(src, f), 'utf8').replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '');
    assert.doesNotMatch(s, /レベル/, `${f}: 強さは「ゆるめ・ふつう・がっちり」で言う`);
    assert.doesNotMatch(s, /端末/, `${f}: 「このパソコン」と言う`);
    assert.doesNotMatch(s, /ぼか[しすさ]/, `${f}: ぼかしではなく、たたむ・隠す`);
  }
});

test('カバーと帯の言葉に、作る側の呼び名を出さない', () => {
  const all = [...Object.values(T.cover.reason), ...Object.values(T.media.reason), ...Object.values(T.opened.why), T.cover.title, T.opened.marked, T.peek.title];
  for (const s of all) assert.doesNotMatch(s, /確定語|関連語|FF14 勢/, s);
});
