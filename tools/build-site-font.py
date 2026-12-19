#!/usr/bin/env python3
"""登録サイト用の丸ゴシック（M PLUS Rounded 1c、SIL OFL 1.1）を、サイトで使う文字だけに絞って woff2 にする。

使い方（fonttools と brotli が要る: pip install fonttools brotli）:
  python3 tools/build-site-font.py <MPLUSRounded1c-Regular.ttf> <MPLUSRounded1c-ExtraBold.ttf> [対象フォルダ]
対象フォルダを省くと site/。試作（prototypes/top など）にも使える。
フォントは https://github.com/google/fonts/tree/main/ofl/mplusrounded1c から取得する。
サイトの文言を変えたら作り直す（入っていない漢字は端末のフォントで表示される）。
"""
import pathlib
import sys

from fontTools import subset

root = pathlib.Path(__file__).resolve().parent.parent
site = pathlib.Path(sys.argv[3]).resolve() if len(sys.argv) > 3 else root / 'site'

chars = set()
for p in list(site.glob('*.html')) + list(site.glob('*.js')):
    chars.update(p.read_text(encoding='utf-8'))
# ASCII・全角英数・かな・記号はまるごと入れる（入力欄で打つ文字のため）
ranges = [(0x20, 0x7E), (0x3000, 0x303F), (0x3040, 0x309F), (0x30A0, 0x30FF), (0xFF01, 0xFF5E), (0x2010, 0x2027)]
for a, b in ranges:
    chars.update(chr(c) for c in range(a, b + 1))
chars.update('●○・…〜ー')
text = ''.join(sorted(c for c in chars if c.isprintable()))

out = site / 'fonts'
out.mkdir(exist_ok=True)
for src, name in zip(sys.argv[1:3], ['rounded-400.woff2', 'rounded-800.woff2']):
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = ['*']
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    font = subset.load_font(src, opts)
    s = subset.Subsetter(opts)
    s.populate(text=text)
    s.subset(font)
    subset.save_font(font, str(out / name), opts)
    print(name, (out / name).stat().st_size // 1024, 'KB')
