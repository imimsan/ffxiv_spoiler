const test = require('node:test');
const assert = require('node:assert/strict');

test('サイト: サーバーと公開先の URL が、サイト・拡張機能・_headers で同じ', async () => {
  const { problems } = await import('../tools/check-site.mjs');
  assert.deepEqual(problems().filter((p) => p.kind === 'url'), []);
});
