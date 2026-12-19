const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SF = require('./load-shared.js');

const root = path.join(__dirname, '..');
const brand = JSON.parse(fs.readFileSync(path.join(root, 'branding.json'), 'utf8'));
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('名前は branding.json から作ったものと一致している（npm run build:brand 済み）', () => {
  for (const lang of ['ja', 'en']) {
    const m = JSON.parse(read(`extension/_locales/${lang}/messages.json`));
    assert.equal(m.appName.message, brand[lang].name);
  }
  assert.equal(SF.BRAND.name, brand.ja.name);
  assert.equal(SF.CONFIG.APP_NAME, brand.ja.name);
  assert.match(read('site/brand.js'), new RegExp(brand.ja.name));
  assert.match(read('docs/store-listing.md'), new RegExp(`名前（英語）\\*\\*: ${brand.en.name}`));
  const manifest = JSON.parse(read('extension/manifest.json'));
  assert.equal(manifest.name, '__MSG_appName__');
});

test('名前に商標（FF14・ファイナルファンタジー）を入れていない', () => {
  for (const lang of ['ja', 'en']) {
    assert.doesNotMatch(brand[lang].name, /ff ?14|ff ?xiv|final ?fantasy|ファイナルファンタジー/i);
  }
});
