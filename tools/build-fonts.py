#!/usr/bin/env python3
"""ガラスのデザインで使う書体を、使う文字だけに絞って woff2 にする（拡張機能の画面と登録サイトで同じファイルを使う）。

  Inter（欧文・数字。SIL OFL 1.1）          … 太さ 200〜600 の可変フォント 1 つ
  Zen Kaku Gothic New（和文。SIL OFL 1.1） … 400・500・700 の 3 つ

使い方（fonttools と brotli が要る: pip install fonttools brotli）:
  python3 tools/build-fonts.py <Inter[opsz,wght].ttf> <ZenKakuGothicNew-Regular.ttf> <…-Medium.ttf> <…-Bold.ttf>
フォントは https://github.com/google/fonts の ofl/inter と ofl/zenkakugothicnew から取得する。
画面の文言を変えたら作り直す（入っていない漢字は端末のフォントで表示される）。
X の上に差し込む部品（content.css）では読み込まない。X のページに書体を足すと重くなるため。
"""
import pathlib
import sys
import tempfile

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

root = pathlib.Path(__file__).resolve().parent.parent
outs = [root / 'extension' / 'src' / 'ui' / 'fonts', root / 'site' / 'fonts']

# 画面に出る文字を集める（拡張機能の画面・文言と、サイトのページ）
chars = set()
sources = []
for pat in ['extension/src/**/*.html', 'extension/src/**/*.js', 'extension/_locales/**/*.json', 'site/*.html', 'site/*.js']:
    # data/ と care.js は判定に使う言葉で、画面には出ない
    sources += [p for p in root.glob(pat) if '/src/data/' not in p.as_posix() and p.name != 'care.js']
for p in sources:
    chars.update(p.read_text(encoding='utf-8'))
# かな・全角英数・記号はまるごと入れる（入力欄で打つ文字のため）
for a, b in [(0x3000, 0x303F), (0x3040, 0x309F), (0x30A0, 0x30FF), (0xFF01, 0xFF5E), (0x2010, 0x2027)]:
    chars.update(chr(c) for c in range(a, b + 1))
chars.update('●○・…〜ー→←↑↓×※')
jp_text = ''.join(sorted(c for c in chars if c.isprintable() and ord(c) > 0x7E))
latin_text = ''.join(chr(c) for c in list(range(0x20, 0x7F)) + list(range(0xA0, 0x100))) + '‘’“”–—…·•→←×'


def options():
    o = subset.Options()
    o.flavor = 'woff2'
    # 字形の切り替えは、横書きでふつうに使うものだけ残す（縦書き用などを入れると 1.5 倍の大きさになる）
    o.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    o.notdef_outline = True
    return o


def save(font, text, name):
    o = options()
    s = subset.Subsetter(o)
    s.populate(text=text)
    s.subset(font)
    for out in outs:
        out.mkdir(parents=True, exist_ok=True)
        subset.save_font(font, str(out / name), o)
    print(name, (outs[0] / name).stat().st_size // 1024, 'KB')


inter_src, *zen_src = sys.argv[1:5]
inter = TTFont(inter_src)
# 文字の大きさで形を変える軸は既定（14）に固定し、太さは 200〜600 だけ残す
inter = instancer.instantiateVariableFont(inter, {'opsz': 14, 'wght': (200, 400, 600)})
tmp = pathlib.Path(tempfile.mkdtemp()) / 'inter.ttf'
inter.save(tmp)  # いちど書き出してから読み直す（そのまま絞ると表の読み込みで失敗する）
save(subset.load_font(str(tmp), options()), latin_text, 'inter.woff2')
for src, w in zip(zen_src, [400, 500, 700]):
    save(subset.load_font(src, options()), jp_text, f'zenkaku-{w}.woff2')
print('和文', len(jp_text), '字')
