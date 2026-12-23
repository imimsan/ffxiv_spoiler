// 画面の文字が、同梱の書体に入っているか。入っていない字だけ、端末の書体に替わって見た目がそろわなくなる。
// 落ちたら tools/build-fonts.py で作り直す（文言を変えたあとの、いちばん最後に）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/** woff2 から、入っている文字の一覧（cmap）を読む */
function charsOf(file) {
  const b = fs.readFileSync(path.join(root, file));
  let p = 48;
  const num = () => {
    let v = 0;
    for (;;) {
      const x = b[p++];
      v = v * 128 + (x & 127);
      if (!(x & 128)) return v;
    }
  };
  let at = 0;
  let cmapAt = -1;
  for (let i = b.readUInt16BE(12); i > 0; i--) {
    const flag = b[p++];
    const tag = flag & 63;
    let name = tag === 0 ? 'cmap' : '';
    if (tag === 63) {
      name = b.toString('latin1', p, p + 4);
      p += 4;
    }
    const kind = flag >> 6;
    const size = num();
    // glyf（10）と loca（11）は 3 が「そのまま」、ほかは 0 が「そのまま」
    const packed = tag === 10 || tag === 11 ? kind !== 3 : kind !== 0;
    const stored = packed ? num() : size;
    if (name === 'cmap') cmapAt = at;
    at += stored;
  }
  const d = zlib.brotliDecompressSync(b.subarray(p, p + b.readUInt32BE(20))).subarray(cmapAt);
  const have = new Set();
  for (let i = 0; i < d.readUInt16BE(2); i++) {
    const t = d.subarray(d.readUInt32BE(4 + i * 8 + 4));
    if (t.readUInt16BE(0) === 12) {
      for (let g = 0; g < t.readUInt32BE(12); g++) {
        for (let c = t.readUInt32BE(16 + g * 12); c <= t.readUInt32BE(20 + g * 12); c++) have.add(c);
      }
    } else if (t.readUInt16BE(0) === 4) {
      const n = t.readUInt16BE(6);
      for (let s = 0; s < n; s += 2) {
        const end = t.readUInt16BE(14 + s);
        for (let c = t.readUInt16BE(16 + n + s); c <= end && c < 0xffff; c++) have.add(c);
      }
    }
  }
  return have;
}

/** 画面に出る文字（コメントは除く） */
function shown(file) {
  let s = read(file);
  s = file.endsWith('.html') ? s.replace(/<!--[\s\S]*?-->/g, '') : s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*/gm, '');
  return s;
}
const files = (dir, re) => fs.readdirSync(path.join(root, dir)).filter((f) => re.test(f)).map((f) => `${dir}/${f}`);

const SETS = {
  サイト: { fonts: 'site/fonts', files: files('site', /\.(html|js)$/) },
  拡張機能の画面: {
    fonts: 'extension/src/ui/fonts',
    // X の上の言葉（content/texts.js）は、ようこその見本や設定にも出る。care.js は判定に使う言葉で、画面には出ない
    files: ['popup', 'options', 'welcome', 'ui', 'shared'].flatMap((d) => files(`extension/src/${d}`, /\.(html|js)$/)).filter((f) => !f.endsWith('/care.js')).concat('extension/src/content/texts.js'),
  },
};

for (const [name, set] of Object.entries(SETS)) {
  test(`書体: ${name}の文字が、すべて同梱の書体に入っている`, () => {
    for (const w of [400, 500, 700]) {
      const have = charsOf(`${set.fonts}/zenkaku-${w}.woff2`);
      assert.ok(have.has('傘'.codePointAt(0)), '書体の読み取りに失敗している');
      for (const f of set.files) {
        // ひらがな・カタカナ・漢字・全角の記号だけを見る（英数字は Inter、絵文字は端末の書体）
        const miss = [...new Set(shown(f))].filter((c) => /[\u3001-\u30ff\u4e00-\u9fff\uff01-\uff5e]/.test(c) && !have.has(c.codePointAt(0)));
        assert.deepEqual(miss, [], `${f} の文字が zenkaku-${w} にない`);
      }
    }
  });
}
