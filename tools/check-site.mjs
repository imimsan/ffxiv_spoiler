// 登録サイトを公開する前の確かめ: node tools/check-site.mjs
// 書きかけの【 】と、URL の食い違い（サーバー・公開先）を見つけたら止める。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const root = path.join(path.dirname(here), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

/** 見つかった問題の一覧。draft: 書きかけ、url: URL の食い違い */
export function problems() {
  const out = [];
  const pages = fs.readdirSync(path.join(root, 'site')).filter((f) => /\.(html|js|ics|txt)$/.test(f));
  for (const f of pages) {
    const m = read(`site/${f}`).replace(/<!--[\s\S]*?-->/g, '').match(/【[^】]*】/);
    if (m) out.push({ kind: 'draft', text: `site/${f} に、書きかけの ${m[0]} が残っています` });
  }
  const ext = read('extension/src/shared/config.js');
  const api = read('site/config.js').match(/API_BASE: '([^']+)'/)[1];
  if (!ext.includes(`API_BASE: '${api}'`)) out.push({ kind: 'url', text: 'site/config.js と拡張機能の config.js で、API_BASE が違います' });
  if (!read('site/_headers').includes(`connect-src ${api};`)) out.push({ kind: 'url', text: `site/_headers の connect-src が ${api} ではありません（ブラウザが通信を止めます）` });
  const site = ext.match(/SITE_URL: '([^']+)'/)[1];
  if (!read('extension/manifest.json').includes(`"${site}*"`)) out.push({ kind: 'url', text: `manifest.json の externally_connectable に ${site}* がありません` });
  for (const f of pages) {
    const other = (read(`site/${f}`).match(/https:\/\/[\w.-]+\.pages\.dev\//g) || []).find((u) => u !== site);
    if (other) out.push({ kind: 'url', text: `site/${f} の ${other} が、公開先（${site}）と違います` });
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === here) {
  const found = problems();
  found.forEach((p) => console.error('・' + p.text));
  if (found.length) {
    console.error('止めました: 上を直してから公開してください');
    process.exit(1);
  }
  console.log('公開して大丈夫です');
}
