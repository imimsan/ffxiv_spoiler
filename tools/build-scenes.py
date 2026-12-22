"""X の上のカバーに使う情景の絵を、ポップアップの絵（extension/src/ui/img/scene-*.webp）から作り直す。

X の上では画像ファイルを読まないので、絵の下のほう（山と霧）を切り出して小さくし、content.css の --sf-scene に埋め込む。
ポップアップの絵を替えたときだけ動かす。AVIF を書ける Pillow（11.3 以上）が要る。

  python3 tools/build-scenes.py
"""
import base64
import io
import pathlib
import re

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent / 'extension/src'
CSS = ROOT / 'content/content.css'
TOP, BOTTOM = 870, 1570  # 切り出すところ（絵は 1140×1800）
WIDTH = 760  # カバーの幅（約 520px）を 2 倍の細かさの画面で見ても粗くない大きさ
# WebP だと、暗い絵のなだらかなところに四角い模様が出る。AVIF は同じくらいの大きさで模様が出ない
QUALITY = 55


def scene(name):
    im = Image.open(ROOT / f'ui/img/scene-{name}.webp').convert('RGB')
    im = im.crop((0, TOP, im.width, BOTTOM)).resize((WIDTH, round(WIDTH * (BOTTOM - TOP) / im.width)), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, 'AVIF', quality=QUALITY, speed=0, subsampling='4:4:4')
    return out.getvalue()


css = CSS.read_text(encoding='utf-8')
for name in ('blue', 'pink', 'light', 'dark'):
    # その色の並び（既定の青は html {、ほかは html[data-sf-palette="…"] {）の中の --sf-scene を差し替える
    head = '\nhtml {' if name == 'blue' else f'\nhtml[data-sf-palette="{name}"] {{'
    start = css.index(head)
    data = scene(name)
    url = '--sf-scene: url("data:image/avif;base64,%s")' % base64.b64encode(data).decode()
    m = re.compile(r'--sf-scene: url\("data:image/[a-z]+;base64,[^"]+"\)').search(css, start)
    if not m or css.find('\n}', start) < m.start():
        raise SystemExit(f'{name}: --sf-scene が見つかりません')
    css = css[: m.start()] + url + css[m.end() :]
    print(f'{name}: {len(data)} バイト')
CSS.write_text(css, encoding='utf-8')
