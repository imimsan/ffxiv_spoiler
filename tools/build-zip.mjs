// Chrome ウェブストアに出す zip を作る: node tools/build-zip.mjs
// extension/ をそのまま固めるが、開発用の localhost の項目だけ外す。
// 設定値が仮のまま（example の URL・未設定の ID）なら止める。
// 出力: dist/spoiler-umbrella-<version>.zip
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ext = path.join(root, 'extension');

function fail(msg) {
  console.error('止めました: ' + msg);
  process.exit(1);
}

// ---- 入れるファイルを集める ----
const SKIP = new Set(['.DS_Store', 'Thumbs.db']);
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    if (SKIP.has(name) || name.startsWith('.')) continue;
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const files = new Map(); // zip 内のパス → Buffer
for (const p of walk(ext)) files.set(path.relative(ext, p).split(path.sep).join('/'), fs.readFileSync(p));

// ---- manifest: localhost を外す ----
const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
const ec = manifest.externally_connectable;
if (ec && ec.matches) ec.matches = ec.matches.filter((m) => !/^http:\/\/localhost/.test(m));
files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));

// ---- config.js: localhost を外し、仮の値が残っていないか確かめる ----
let config = files.get('src/shared/config.js').toString('utf8');
config = config.replace(/,\s*'http:\/\/localhost:\d+'/g, '');
if (/example\.workers\.dev|REPLACE_WITH/.test(config)) fail('extension/src/shared/config.js に仮の値が残っています');
if (/^[^/]*localhost/m.test(config)) fail('config.js の localhost を外せませんでした');
files.set('src/shared/config.js', Buffer.from(config));

// ---- 必要なファイルがそろっているか ----
for (const need of ['src/shared/brand.js', 'src/data/initial-lists.js', 'icons/icon128.png', '_locales/ja/messages.json']) {
  if (!files.has(need)) fail(`${need} がありません（npm run build:brand / build:lists を先に実行）`);
}
const used = new Set([
  manifest.background.service_worker,
  manifest.options_ui.page,
  manifest.action.default_popup,
  ...Object.values(manifest.icons),
  ...manifest.content_scripts.flatMap((c) => [...(c.js || []), ...(c.css || [])]),
]);
for (const f of used) if (!files.has(f)) fail(`manifest が指す ${f} がありません`);

// ---- zip を書く（無圧縮ではなく deflate。外部コマンドを使わない） ----
const local = [];
const central = [];
let offset = 0;
const DOS_TIME = 0; // 時刻は 1980-01-01 00:00 に固定（同じ中身なら同じ zip になる）
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
for (const [name, data] of files) {
  const nameBuf = Buffer.from(name, 'utf8');
  const comp = zlib.deflateRawSync(data, { level: 9 });
  const crc = zlib.crc32(data);
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(20, 4);
  h.writeUInt16LE(0x0800, 6); // UTF-8 の名前
  h.writeUInt16LE(8, 8);
  h.writeUInt16LE(DOS_TIME, 10);
  h.writeUInt16LE(DOS_DATE, 12);
  h.writeUInt32LE(crc, 14);
  h.writeUInt32LE(comp.length, 18);
  h.writeUInt32LE(data.length, 22);
  h.writeUInt16LE(nameBuf.length, 26);
  h.writeUInt16LE(0, 28);
  local.push(h, nameBuf, comp);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0);
  c.writeUInt16LE(20, 4);
  c.writeUInt16LE(20, 6);
  c.writeUInt16LE(0x0800, 8);
  c.writeUInt16LE(8, 10);
  c.writeUInt16LE(DOS_TIME, 12);
  c.writeUInt16LE(DOS_DATE, 14);
  c.writeUInt32LE(crc, 16);
  c.writeUInt32LE(comp.length, 20);
  c.writeUInt32LE(data.length, 24);
  c.writeUInt16LE(nameBuf.length, 28);
  c.writeUInt32LE(offset, 42);
  central.push(c, nameBuf);
  offset += h.length + nameBuf.length + comp.length;
}
const cdSize = central.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.size, 8);
end.writeUInt16LE(files.size, 10);
end.writeUInt32LE(cdSize, 12);
end.writeUInt32LE(offset, 16);

const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `spoiler-umbrella-${manifest.version}.zip`);
fs.writeFileSync(out, Buffer.concat([...local, ...central, end]));
console.log(`作りました: ${path.relative(root, out)}（${files.size} ファイル、${Math.round(fs.statSync(out).size / 1024)} KB）`);
