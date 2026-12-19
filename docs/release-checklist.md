# 公開までの残り（オーナーの作業）

設定値（API のアドレス、D1 の ID）と提出用 zip はリポジトリ側で用意済みです。ここに並べたのは、アカウント・鍵・本物の X が必要で、オーナーにしかできない作業です。上から順に進めます。コマンドはリポジトリの直下から実行します。

## 1. PR をマージして手元を最新にする

- GitHub で PR #1 を main にマージします（既定ブランチはもう main なので、切り替えは不要です）。
- 手元で `git switch main && git pull` を実行します。

## 2. サーバーを最新のコードで公開し直す（無料）

```sh
cd server
npx wrangler secret list            # ADMIN_TOKEN と REPORTER_SALT の 2 つが出れば OK（なければ deploy-cloudflare.md の 5）
npm run migrate:remote              # 新しい表の変更はありません。「適用済み」と出れば OK
npx wrangler deploy
curl https://ffxiv-spoiler-api.spoiler-umbrella.workers.dev/v1/version
```

- 公開し直しが要る理由: 今日、遠隔設定の検証に新しい項目（発売日、見直しの日、X の画面の見つけ方 3 つ）を足したためです。公開し直さないと、この項目を遠隔で変えようとしたときにサーバーが受け付けません。
- 配る設定（遠隔設定）の更新は不要です。新しい項目の初期値（発売日 2027-02-23、見直しの日 7・14・21 日目など）は拡張機能に入っています。
- 最後の `curl` で `{"list":…,"config":…}` が返れば OK です。

## 3. 初期の確定語の綴りを確かめる

- `lists/initial.json` の語を、公式の表記と 1 つずつ照らし合わせます。
- 直したら、次を実行します。

```sh
npm run build:lists
cd server && npm run seed:remote
```

- 直した語は、拡張機能にも同梱されます。そのため、手順 6 の zip は直したあとに作ります。

## 4. 登録サイトを公開する（無料）

```sh
cd server
npx wrangler pages deploy ../site --project-name ffxiv-spoiler --branch main
```

- 最後に出る URL が `https://ffxiv-spoiler.pages.dev` であることを確かめます。
- 違う URL になったときは、次の 3 か所をその URL に直してから、手順 6 の zip を作ります。
  - `extension/src/shared/config.js` の `SITE_ORIGINS` と `SITE_URL`
  - `extension/manifest.json` の `externally_connectable`
  - `docs/store-listing.md` のプライバシーポリシーの URL

## 5. 本物の X で確かめる（必須）

テストは X を模した画面で通しています。本物の X の画面の作りは確かめられていないため、この手順は省けません。

1. `node tools/build-zip.mjs` で zip を作り、適当なフォルダに展開します。
2. `chrome://extensions` でデベロッパー モードをオンにし、展開したフォルダを「パッケージ化されていない拡張機能を読み込む」で読み込みます。
3. ログインした X で、次を確かめます。

| 確かめること | 期待する結果 |
|---|---|
| 初期リストの語を含む投稿 | 「ネタバレの可能性があります」とたたまれる |
| 「#ネタバレ注意」が付いた投稿 | たたまれ、理由が「ネタバレ注意のタグ」 |
| ホームを開く | 「フォロー中」タブに切り替わる |
| 投稿欄に登録語を書く | 下に注意が出て、「付ける」でタグが入る（送らずに消してよい） |
| 右の「おすすめユーザー」枠 | 出てこない |
| トレンド欄・検索候補 | 隠れる |
| ポップアップ | 件数と「発売まであと N 日」が出る |

- うまく動かない項目は、画面ごとスクリーンショットを送ってください。X の画面の見つけ方は、遠隔設定の `selectors` で直せます。拡張機能の更新は要りません。

## 6. Chrome ウェブストアに提出する

> デベロッパー登録には Google の登録料（一度だけ 5 米ドル）がかかります。

1. https://chrome.google.com/webstore/devconsole でデベロッパー登録をします。
2. 「新しいアイテム」から `dist/spoiler-umbrella-0.1.0.zip` を上げます。この時点ではまだ公開されません。拡張機能の ID が決まります。
3. 決まった ID を `site/config.js` の `EXTENSION_ID` に入れます。`STORE_URL` も、そのアイテムのストアの URL にします。
4. 手順 4 のコマンドで、サイトを公開し直します。
5. 掲載情報を `docs/store-listing.md` のとおりに入れます。入れるのは次のものです。
   - 名前、概要、説明、カテゴリ
   - 単一用途、権限の理由、データの使用
   - プライバシーポリシーの URL
6. `docs/store/` の画像 6 枚を入れます。
   - スクリーンショット 5 枚
   - プロモーション タイル 1 枚
7. 紹介動画を入れる場合（任意）は、`spoiler-umbrella-promo-16x9-30s.mp4` を YouTube に上げ、その URL を入れます。動画は project files の `promo-video/` にあります。
8. 審査に出します。
   - 目安は、アーリーアクセス開始の 1 週間前です（仕様 2.11）。
   - 審査が通ったあとに公開するよう、「審査後に手動で公開」を選んでおくと安心です。

## 7. 公開したあと

- ストアから入れた拡張機能で、登録サイトの「クリアしましたか？」が出ることを確かめます。
  - 出ない場合は、`EXTENSION_ID` がストアの ID になっているかを見直します。
- 版を上げて出し直すときは、次の順に進めます。
  1. `extension/manifest.json` の `version` を上げる
  2. `node tools/build-zip.mjs` で zip を作る
  3. その zip を上げる
