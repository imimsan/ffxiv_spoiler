// branding.json（名前の唯一の置き場所）から、名前を使うファイルを作り直す。
//   - extension/_locales/{ja,en}/messages.json（manifest の名前・説明）
//   - extension/src/shared/brand.js（拡張機能の画面で使う名前）
//   - site/brand.js（登録サイトで使う名前）
//   - docs/store-listing.md の <!-- brand --> で囲んだ部分
// 使い方: node tools/build-brand.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const brand = JSON.parse(readFileSync(join(root, 'branding.json'), 'utf8'));

for (const lang of ['ja', 'en']) {
  const b = brand[lang];
  const dir = join(root, 'extension/_locales', lang);
  mkdirSync(dir, { recursive: true });
  const messages = {
    appName: { message: b.name, description: '拡張機能の名前（branding.json から自動生成）' },
    appShortName: { message: b.shortName },
    appDesc: { message: b.description },
  };
  writeFileSync(join(dir, 'messages.json'), JSON.stringify(messages, null, 2) + '\n');
}

const data = { name: brand.ja.name, shortName: brand.ja.shortName, nameEn: brand.en.name };
const header = '// 自動生成: node tools/build-brand.mjs（元: branding.json）。直接編集しない。\n';
writeFileSync(
  join(root, 'extension/src/shared/brand.js'),
  header + `(function (root) {\n  const SF = root.SF || (root.SF = {});\n  SF.BRAND = Object.freeze(${JSON.stringify(data)});\n})(globalThis);\n`
);
writeFileSync(join(root, 'site/brand.js'), header + `window.SF_BRAND = ${JSON.stringify(data)};\n`);

const listingPath = join(root, 'docs/store-listing.md');
const listing = readFileSync(listingPath, 'utf8').replace(
  /<!-- brand -->[\s\S]*?<!-- \/brand -->/,
  `<!-- brand -->\n- **名前（日本語）**: ${brand.ja.name}\n- **名前（英語）**: ${brand.en.name}\n<!-- /brand -->`
);
writeFileSync(listingPath, listing);
console.log(`name: ${brand.ja.name} / ${brand.en.name}`);
