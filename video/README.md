# 紹介動画

HTML のアニメーションを [HyperFrames](https://github.com/heygen-com/hyperframes)（Apache 2.0）で MP4 に書き出す。音声・BGM なし。

| 版 | 大きさ | 長さ | 使いみち |
| --- | --- | --- | --- |
| `landscape/` | 1920×1080（16:9） | 30 秒 | Chrome ウェブストアの紹介動画（YouTube に載せてリンク）、X の告知 |
| `portrait/` | 1080×1920（9:16） | 15 秒 | X の告知（スマホ向け） |

## 書き出し

Node.js 22.19 以上と FFmpeg が必要。

```
cd video
npm install
npm run render:landscape   # out/promo-16x9-30s.mp4
npm run render:portrait    # out/promo-9x16-15s.mp4
```

`HYPERFRAMES_NO_TELEMETRY=1` で HyperFrames の利用状況の送信を止めている。

## 中身

- `shared/rain-scene.js`: 夜の雨と傘。登録サイトのトップページ試作（design/top-proto の prototypes/top/rain.js）を、時刻を指定して描ける形に作り直したもの。乱数の種を固定しているので、同じ時刻なら同じ絵になる。
- `shared/timeline.js`: 架空のタイムライン。たたんだ投稿の表示は、拡張機能が実際に差し込む要素と CSS（extension/src/content/content.css）をそのまま使う。
- 投稿・人の名前・語はすべて架空。特定の SNS のロゴや名前は画面に出さない。
- 書体: M PLUS Rounded 1c、Noto Sans JP（どちらも SIL OFL 1.1。`fonts/` に許諾文）。GSAP は GSAP の無料ライセンス。
