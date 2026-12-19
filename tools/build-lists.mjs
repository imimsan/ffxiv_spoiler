// lists/initial.json（開発者の初期リスト・平文）から
//   - extension/src/data/initial-lists.js（拡張機能に同梱。難読化済み）
//   - server/seed.sql（D1 に開発者登録として入れる SQL。git 管理外）
// を作る。使い方: node tools/build-lists.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize } from '../server/src/normalize.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = JSON.parse(readFileSync(join(root, 'lists/initial.json'), 'utf8'));

const uniq = (a) => [...new Set(a.filter(Boolean))].sort();
const words = (a) => uniq((a || []).map(normalize));
const handles = (a) => uniq((a || []).map((h) => String(h).trim().replace(/^@/, '').toLowerCase()));
const lists = { spoiler: words(src.spoiler), related: words(src.related), authors: handles(src.authors) };

const b64 = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const js = `// 自動生成: node tools/build-lists.mjs（元: lists/initial.json）。直接編集しない。
// 開発者の初期リスト。うっかり目に入らないよう base64 にしてある（仕様 2.5）。
(function (root) {
  const SF = root.SF || (root.SF = {});
  SF.INITIAL_LISTS = Object.freeze({
    spoiler: '${b64(lists.spoiler)}',
    related: '${b64(lists.related)}',
    authors: '${b64(lists.authors)}',
  });
})(globalThis);
`;
writeFileSync(join(root, 'extension/src/data/initial-lists.js'), js);

const q = (s) => `'${s.replace(/'/g, "''")}'`;
const rows = [
  ...lists.spoiler.map((v) => ['spoiler', v]),
  ...lists.related.map((v) => ['related', v]),
  ...lists.authors.map((v) => ['author', v]),
];
const sql =
  rows
    .map(
      ([k, v]) =>
        `INSERT INTO entries (kind, value, dev, dev_removed) VALUES (${q(k)}, ${q(v)}, 1, 0) ON CONFLICT(kind, value) DO UPDATE SET dev = 1, dev_removed = 0;`
    )
    .join('\n') + '\nDELETE FROM snapshot;\n';
writeFileSync(join(root, 'server/seed.sql'), sql);
console.log(`spoiler ${lists.spoiler.length} / related ${lists.related.length} / authors ${lists.authors.length}`);
