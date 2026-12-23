# ネタバレよけ傘（Spoiler Umbrella）

X（PC 版）で FF14 8.0「白銀のワンダラー」のネタバレを見ずに済むようにする Chrome 拡張機能です。
仕様はプロジェクトの `spec_v3.md` を参照してください。名前は `branding.json` だけで決めていて、変えたら `npm run build:brand` を実行します。

## 構成

| ディレクトリ | 中身 |
|---|---|
| `extension/` | Chrome 拡張機能（Manifest V3、ビルド不要） |
| `server/` | 共有サーバー（Cloudflare Workers ＋ D1） |
| `site/` | 登録サイト・使い方ガイド・プライバシーポリシー（Cloudflare Pages に置く静的ファイル） |
| `lists/initial.json` | 開発者の初期リスト（平文）。`npm run build:lists` で拡張機能用・サーバー用を作る |
| `test/` | 単体テスト（`npm test`）と、ブラウザーで動かすテスト（`e2e/`・`nonfunc/`・`perf/`） |

### 拡張機能の中身

- `src/shared/normalize.js` 表記をそろえる（全角/半角・ひらがな/カタカナ・空白・英字の大小）
- `src/shared/judge.js` 判定（キャッシュ → キーワード → 投稿者）と、「隠さない人」の扱い
- `src/shared/care.js` 書き手の断り書き（「※ネタバレあり」「8.0バレ注意」など）を見分ける決まり。直したら `test/care.test.js` で確かめる（見本は `test/care-corpus.txt` と `test/care-posts.txt`）
- `src/shared/remote-config.js` 遠隔設定の初期値と確かめ方。傘の開け閉め（閉じておく時間・予約・語の配布の終わり）もここで決める
- `src/shared/shared-list.js` 届いた配布リストを確かめ、こわれた・急に減ったリストで守りが外れないようにする
- `src/shared/common-words.js`・`src/data/everyday.js` ふだんの投稿にもよく出る言葉。登録されても、みんなには配らない（サーバーも同じ一覧を使う）
- `src/content/extract.js` X の投稿から ID・本文・投稿者・引用元・画像の有無を取り出す
- `src/content/dom.js` X のページに足す部品（要素・ボタン・アイコン）を作る道具
- `src/content/texts.js` 隠した投稿のカバーと、開いたあとの帯に出す言葉
- `src/content/layout.js` 投稿の中の名前の行・列を見つけ、案内や帯を置く場所を決める
- `src/content/guard.js` 投稿の外（通知・ニュース・記事・タブの題名など）で、ネタバレ語のある 1 行を隠す
- `src/content/content.js` 投稿をたたむ・画像を隠す・トレンド欄・文字選択で登録・投稿ごとのメニュー・計測
- `src/background.js` 配布リストの取得（15 分おき）・登録の送信（1 日の上限を超えた分は翌日に送る）・ツールバーの印・右クリックメニュー・登録サイトとの連携
- `src/popup/` 傘の開け閉め・守りの強さ・語の登録・みんなの登録数（件数だけ）
- `src/welcome/` 入れた直後の案内（見本のタイムラインで強さを選ぶ）、`src/options/` 設定ページ
- `src/ui/` 3 つの画面で共通の部品（色・書体・背景の絵・強さのボタン）

### 強さの呼び名

画面では番号でなく名前で呼びます（番号は、保存する値と「細かく選ぶ（1〜5）」だけ）。

| 値 | 呼び名 | 隠すもの |
|---|---|---|
| 0 | （傘を閉じている） | 何も隠さない |
| 1 | ゆるめ | ネタバレ語を含む投稿と、トレンド欄 |
| 2 | ゆるめ＋ | ＋ FF14の話題の語を含む投稿 |
| 3 | ふつう（はじめの強さ） | ＋ FF14をプレイしている人の画像・動画 |
| 4 | ふつう＋ | ＋ FF14をプレイしている人の投稿をまるごと |
| 5 | がっちり | ＋ だれの投稿でも画像・動画 |

コードの中では、ネタバレ語を `spoiler`（以前の「確定語」）、FF14の話題の語を `related`（以前の「関連語」）と書きます。

## 開発

```sh
npm install
npm test             # 単体テスト（Node 22 以上）
npm run ui           # 画面のテスト（本物の拡張機能を、X をまねたページで動かす）
npm run nonfunc      # 読みやすさ・プライバシー・速さ・こわれにくさ
npm run flow && npm run a11y && npm run perf   # 設定の流れ・配置、読み上げ、X の重くなり方
npm run build:lists  # lists/initial.json を変えたら実行
```

### 拡張機能を試す

1. `chrome://extensions` で「デベロッパーモード」をオン
2. 「パッケージ化されていない拡張機能を読み込む」で `extension/` を選ぶ
3. x.com を開く（はじめの強さは「ふつう」）

サーバーをまだ置いていない間は、配布リストの取得と送信が失敗するだけで、手元の登録と初期リストで動きます（送れなかった登録は次の同期で送り直します）。

### サーバー（Cloudflare Workers ＋ D1）

はじめて公開するときは、アカウント作成から動作確認までを順に書いた [docs/deploy-cloudflare.md](docs/deploy-cloudflare.md) を見てください。下はその要約です。

```sh
cd server
npm install
npx wrangler d1 create ffxiv-spoiler        # 出てきた database_id を wrangler.toml に貼る
npm run migrate:remote
npx wrangler secret put ADMIN_TOKEN          # 開発者用 API のトークン
npx wrangler secret put REPORTER_SALT        # 匿名 ID をハッシュにするソルト（適当な長い文字列）
(cd .. && npm run build:lists) && npm run seed:remote   # 初期リストを開発者登録として入れる
npm run deploy
```

デプロイした URL を `extension/src/shared/config.js` の `API_BASE` に入れます。

- 語を外す決まり: 「この語は間違い」が `removeThreshold` 人以上で、しかも登録した人の半分以上になったとき。配る人数に届く前の票は数えません。登録した本人の「間違い」は、登録の取り消しとして扱います。
- 自動では配らない語（`held`）: ふだんの投稿にもよく出る言葉と、FF14の話題の語と同じ言葉は、人数がそろっても配りません。配りたいときは、下の `admin/entries` で登録します。
- FF14の話題の語（`related`）として配るのは、`admin/entries` と初期リストで開発者が入れた語だけです。
- しきい値（登録 2 人・削除 5 人・1 日 50 件）の初期値は `wrangler.toml` の `[vars]` です。登録・削除の人数は、下の遠隔設定で公開し直さずに変えられます（こちらが優先）。
- 登録・報告・計測の POST は、ほかの Web ページからは受け付けません（ページを見た人に、黙って票を入れさせないため）。同じ IP アドレスからは 1 分に 60 件までで、超えた分は拡張機能があとで送り直します（`wrangler.toml` の `[[ratelimits]]`。アドレスは保存しません）。
- 開発者による追加・取り消し（即時反映）:
  ```sh
  curl -X POST "$API/v1/admin/entries" -H "Authorization: Bearer $ADMIN_TOKEN" \
    -H 'Content-Type: application/json' \
    -d '{"entries":[{"kind":"spoiler","value":"語"},{"kind":"spoiler","value":"語","remove":true}]}'
  ```
- 集計の確認: `GET /v1/admin/summary`（同じトークン）
- 外部の語リストの自動取り込み（15 分ごとの cron）: Google Drive の `spoiler-keywords.txt`（1 行目 `# updated <時刻>`、以降 `語<TAB>件数<TAB>確定|関連`）を読み、件数 5 以上の新しい語だけを開発者登録として足します。人数がそろうのを待っている語は、これで配られるようになります。もう配っている語は変えず、消しもしません。ファイル ID・件数のしきい値・1 回の上限は `wrangler.toml` の `IMPORT_*`。足した語は D1 の `imports` 表、最後の実行結果は `import_state` 表に残ります。取り消すときは上の `admin/entries` に `remove: true` で送ります。今すぐ 1 回動かすときは `curl -X POST "$API/v1/admin/import" -H "Authorization: Bearer $ADMIN_TOKEN"`（`?force=1` で同じファイルも読み直す）。
- 登録サイトの語一覧: `GET /v1/entries`（語そのものは返さず、種類・人数・状態だけ。60 秒キャッシュ）
- 遠隔設定の変更（拡張機能を更新せずに反映。X を開いている人には 1 分ほどで届く。仕様 2.15）:
  ```sh
  # 送った項目だけ変わる。null を送ると同梱の初期値に戻る
  curl -X POST "$API/v1/admin/config" -H "Authorization: Bearer $ADMIN_TOKEN" \
    -H 'Content-Type: application/json' \
    -d '{"config":{"checkSeconds":120,"disabled":true,"disabledMessage":"調整中です"}}'
  ```
  配布に必要な人数（仕様 2.18）も同じ窓口で変えられます。下げるとすぐ配られ、上げると届かなくなった語は配布リストから外れます。
  ```sh
  # テスト: 1 人で配る
  curl -X POST "$API/v1/admin/config" -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
    -d '{"config":{"addThreshold":1}}'
  # 本運用: 種類ごとに（ネタバレ語 5 人・FF14 勢 5 人）。「間違い」で外す人数も変えられる
  curl -X POST "$API/v1/admin/config" -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
    -d '{"config":{"addThreshold":{"spoiler":5,"author":5},"removeThreshold":5}}'
  # 初期値（2 人）に戻す
  curl -X POST "$API/v1/admin/config" -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
    -d '{"config":{"addThreshold":null}}'
  ```
  項目: `addThreshold`（1〜100、または種類ごと。投稿は `post`）、`removeThreshold`（語を外す「間違い」の人数、1〜1000）、`postRemoveRatio`（「ネタバレが見えた」投稿を外すのに要る「隠す必要なかった」の倍率。「見えた」の人数の何倍か、0.5〜100、小数可、初期値 2）、`postRemoveMin`（同じく最低の人数、1〜1000、初期値 5）、`checkSeconds`（30〜3600）、`idleSyncMinutes`、`defaultLevel`、`autoAuthorAction`（`blurMedia` / `none`）、`autoRelatedPosts`、`worlds`、`selectors`（`article` `text` `user` `media` `card` `trends` `me` など。`me` は自分のプロフィールへのリンクで、自分の投稿を隠さないために使う。かっこや引用符が閉じていないものは受け付けない）、`earlyAccessDate`（アーリーアクセスの日。「その日まで閉じる」「その日から強くする」を選んだ人の傘は、この日に合わせて動きます。延期になったら書き換えます）、`releaseDate`（発売日）、`reviewDays`（強さを見直す案内を出す日）、`endDate`（語の配布を終える日。過ぎた日付は受け付けない）、`disabled`、`disabledMessage`。初期値は `extension/src/shared/remote-config.js`。

ローカルで動かすときは `npm run migrate:local && npm run dev`（`.dev.vars` に `ADMIN_TOKEN=...` と `REPORTER_SALT=...` を書く）。

### 通しの確認（手元のみ）

サーバーを置かなくても、手元の `wrangler dev` と利用者 3 人分の Chromium で「X 上で登録 → 登録サイトで登録 → 2 人そろって配布 → 登録していない人の X で隠れる」までを確かめられます。X には接続せず、X をまねたページ（`test/e2e/fixture.js`）を使います。Playwright が必要です。

```sh
(cd server && npm run migrate:local && npm run dev) &
npm run e2e
node test/e2e/features.js   # 1 クリック登録と 8 秒の取り置き、5 秒だけ見る、この語を外す、検索候補、画像の説明文
```

### 登録サイト（Cloudflare Pages）

`site/` をそのまま Cloudflare Pages に置きます。置いたら次を合わせます。

- `site/config.js` の `EXTENSION_ID`（ストアに上げると決まる ID。開発中は `chrome://extensions` の ID）と、`STORE_PUBLIC`（だれでもストアから入れられるようになったら `true`）
- `site/config.js` の `API_BASE` と、`site/_headers` の `connect-src`（同じサーバーの URL）
- `extension/manifest.json` の `externally_connectable.matches`
- `extension/src/shared/config.js` の `SITE_ORIGINS` / `SITE_URL`

公開する前に `node tools/check-site.mjs` で、書きかけの【 】と URL の食い違いがないかを確かめます。

ローカルで試すときは `npx serve site -l 8788` などで `http://localhost:8788` に置けば拡張機能とつながります。

## ストア公開

公開までの手順は [docs/release-checklist.md](docs/release-checklist.md)、掲載する文は [docs/store-listing.md](docs/store-listing.md) にあります。`node tools/build-zip.mjs` で作った zip を Chrome ウェブストアに申請します。審査に数日かかるので、アーリーアクセス開始の 1 週間前には申請します。
プライバシーポリシーは `site/privacy.html` です。

文言を変えたら、書体（`tools/build-fonts.py`。使う文字だけを入れている）→ ガイドの写真（`node test/e2e/guide-shots.js`）→ ストアの画像（`TZ=Asia/Tokyo node test/e2e/screens.js`）の順に作り直します。ポップアップの情景の絵（`extension/src/ui/img/scene-*.webp`）を替えたら、`python3 tools/build-scenes.py` で X の上のカバーの絵も作り直します。

## 語の配布の終わり（遠隔設定の終了日 `endDate` のあと。初期値は発売から 1 か月後）

拡張機能は、終わっても傘を閉じません。まだ遊んでいる人の画面を予告なく見せないよう、最後に受け取った語で守り続けます。登録・報告・計測は送らなくなり、新しく登録した語はそのパソコンだけで使います。終わりの日を書き間違えても直せるよう、更新の確認だけは 1 日 1 回、30 日続けます（サーバーを消したあとは、静かに失敗するだけです）。

登録サイト（Pages）は消しません。拡張機能がこの住所のページを開き、`externally_connectable` でも信用しているため、名前が空くと知らない人に使われるおそれがあります。終了日からは、自動で「雨は、あがりました。」に切り替わります。

```sh
cd server
npx wrangler delete                       # Worker を削除
npx wrangler d1 delete ffxiv-spoiler      # データベースごとデータを削除
```
