const test = require('node:test');
const assert = require('node:assert/strict');
const SF = require('./load-shared.js');

test('全角/半角・英字の大小・ひらがな/カタカナ・空白をそろえる', () => {
  assert.equal(SF.normalize('ＦＦ１４'), 'ff14');
  assert.equal(SF.normalize('FfXiV'), 'ffxiv');
  assert.equal(SF.normalize('ｳﾞｧﾙﾄﾞ'), 'ヴァルド');
  assert.equal(SF.normalize('ゔぁるど'), 'ヴァルド');
  assert.equal(SF.normalize('ウ゛ァルド'), 'ヴァルド'); // 濁点を別の字で書いた形
  assert.equal(SF.normalize('う ゛ぁるト\u3099'), 'ヴァルド');
  assert.equal(SF.normalize('白銀の ワンダラー\n'), '白銀ノワンダラー');
  assert.equal(SF.normalize('＃ＦＦ14'), '#ff14');
  assert.equal(SF.normalize(''), '');
  assert.equal(SF.normalize(null), '');
});

test('拡張機能とサーバーの正規化が一致する', async () => {
  const server = await import('../server/src/normalize.js');
  const samples = ['ＦＦ１４', 'ゔぁるど', 'ｶﾀｶﾅ', 'Hello World', '暁の血盟', 'ゝゞ', '①②', 'ﾊﾟｯﾁ８．０', '😀えもじ', 'ウ゛ァルド', 'は ゜', 'e\u0301 E\u0301', `あ${'\u0301'.repeat(500)}`, 'İ', 'ß', '가'.normalize('NFD')];
  for (const s of samples) {
    assert.equal(server.normalize(s), SF.normalize(s), s);
    assert.equal(SF.normalize(SF.normalize(s)), SF.normalize(s), `もう一度そろえても変わらない: ${s}`); // 保存した語と、消すとき・配るときの語がずれないように
  }
  assert.equal(server.MIN_USER_WORD_LENGTH, SF.MIN_USER_WORD_LENGTH);
  assert.equal(server.MAX_WORD_LENGTH, SF.MAX_WORD_LENGTH);
});

test('1 つの字に印を何千も重ねた文でも、遅くならない', () => {
  const t = performance.now();
  SF.normalize(`あ${'\u0301\u0316'.repeat(20000)}`);
  assert.ok(performance.now() - t < 200);
});

test('難読化は日本語を含めて元に戻せる', () => {
  const v = ['ヴァルド', 'ff14', '白銀ノワンダラー'];
  const enc = SF.encode(v);
  assert.ok(!enc.includes('ヴァルド'));
  assert.deepEqual(SF.decode(enc), v);
  assert.deepEqual(SF.decode('!!!壊れた', []), []);
  assert.deepEqual(SF.decode(undefined, []), []);
});

test('初期リストは読み込めて正規化済み', () => {
  const related = SF.decode(SF.INITIAL_LISTS.related, null);
  assert.ok(Array.isArray(related) && related.length > 0);
  for (const w of related) assert.equal(SF.normalize(w), w);
});
