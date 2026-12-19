#!/bin/sh
# 動画の材料をそろえて、各版のフォルダにコピーする。
# HyperFrames はプロジェクトのフォルダ外の .js を読み込まないため、共通ファイルは各版にコピーして使う。
set -e
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
cp node_modules/gsap/dist/gsap.min.js shared/
cp ../extension/src/content/content.css shared/sf-content.css   # たたんだ投稿の見た目は拡張機能のものをそのまま使う
cp ../extension/icons/icon128.png shared/
G=https://raw.githubusercontent.com/google/fonts/main/ofl
for f in Regular Bold ExtraBold; do
  [ -f fonts/MPLUSRounded1c-$f.ttf ] || curl -sSfL -o fonts/MPLUSRounded1c-$f.ttf $G/mplusrounded1c/MPLUSRounded1c-$f.ttf
done
[ -f fonts/NotoSansJP.ttf ] || curl -sSfL -o fonts/NotoSansJP.ttf "$G/notosansjp/NotoSansJP%5Bwght%5D.ttf"
for d in landscape portrait; do
  rm -rf "$d/shared" "$d/fonts"
  cp -r shared "$d/shared"
  mkdir -p "$d/fonts" && cp fonts/*.ttf fonts/*.txt "$d/fonts/"
done
