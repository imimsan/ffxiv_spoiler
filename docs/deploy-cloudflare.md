# Cloudflare に公開する手順（はじめての人向け）

サーバー（`server/`、Workers ＋ D1）と登録サイト（`site/`、Pages）を、Cloudflare の**無料プラン**で公開する手順です。
上から順に進めれば終わります。全体で 30〜60 分ほどです。

> 画面のメニュー名は Cloudflare 側で変わることがあります。見つからないときは、ダッシュボード上部の検索欄に「D1」「Workers」などと入れると出てきます。

## 0. 用意するもの

- パソコン（Mac / Windows / Linux）とターミナル（Windows は PowerShell）
- **Node.js 22.19 以上**（このリポジトリの wrangler 4.176 の要件）
  ```sh
  node -v   # v22.19.0 以上なら OK。古ければ https://nodejs.org/ から LTS を入れる
  ```
- このリポジトリを手元に取得して、作業ブランチに切り替えておく
  ```sh
  git clone https://github.com/imimsan/ffxiv_spoiler.git
  cd ffxiv_spoiler
  git switch claude/project-thread-cs0bmo   # PR がマージ済みなら main のままでよい
  ```

## 1. Cloudflare のアカウントを作る（ダッシュボード）

1. https://dash.cloudflare.com/sign-up を開き、メールアドレスとパスワードで登録します。
2. 届いた確認メールのリンクを押します。
3. ドメインの追加を勧められても**不要**です（スキップしてかまいません）。今回は `workers.dev` と `pages.dev` の無料の URL を使います。
4. 支払い方法の登録も不要です（無料プランのまま使います）。

## 2. wrangler でログインする

wrangler は Cloudflare を操作するコマンドです。`server/` に入っています。

```sh
cd server
npm install
npx wrangler login
```

ブラウザが開くので、Cloudflare にログインした状態で **「Allow」（許可）** を押します。ターミナルに `Successfully logged in` と出れば完了です。

```sh
npx wrangler whoami   # 自分のメールアドレスとアカウント名が出れば OK
```

## 3. D1 データベースを作り、ID を wrangler.toml に入れる

```sh
npx wrangler d1 create ffxiv-spoiler --location apac
```

結果に次のような行が出ます（値は人によって違います）。

```
"database_id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

- 「設定ファイルに書き足しますか？」と聞かれたら **No** を選びます（このリポジトリの `wrangler.toml` にはもう枠があるため）。
- `server/wrangler.toml` を開き、`database_id = "REPLACE_WITH_DATABASE_ID"` の `REPLACE_WITH_DATABASE_ID` を、出てきた ID に置き換えて保存します。

```toml
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

> この ID は秘密ではありません。コミットしてかまいません。

## 4. 表（スキーマ）を作り、初期リストを入れる

```sh
npm run migrate:remote
```

`0001_init.sql`・`0002_config.sql`・`0003_import.sql`・`0004_held.sql` の 4 つが「✅」になれば完了です（確認を聞かれたら `y`）。

続けて、同梱の初期リスト（発売前に分かっている語・公式アカウント）を開発者登録として入れます。

```sh
(cd .. && npm run build:lists)   # server/seed.sql を作る
npm run seed:remote
```

> ダッシュボードの **Storage & databases → D1 SQL Database → ffxiv-spoiler** を開くと、`entries` などの表ができているのを確かめられます。

## 5. 秘密の値を入れる

2 つの値を入れます。どちらも長いランダムな文字列にして、**どこにも公開しない**でください（`ADMIN_TOKEN` はパスワードマネージャーなどに控えておきます）。

| 名前 | 用途 |
|---|---|
| `ADMIN_TOKEN` | 開発者用の窓口（語の追加・取り消し、集計、遠隔設定・緊急停止）の鍵 |
| `REPORTER_SALT` | 匿名 ID をハッシュにするときの混ぜ物。**公開後は変えない**（変えると同じ人を別人と数えてしまう） |

ランダムな文字列の作り方（どちらか）:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

1 回ずつ実行して、出た文字列をそれぞれ貼り付けます。

```sh
npx wrangler secret put ADMIN_TOKEN     # 「Enter a secret value」と出たら貼り付けて Enter
npx wrangler secret put REPORTER_SALT
```

> Worker がまだないときは「新しく作りますか？」と聞かれるので **Yes** を選びます。

## 6. サーバー（Worker）を公開する

```sh
npm run deploy
```

- はじめてのときは `workers.dev` のサブドメイン（`<好きな名前>.workers.dev`）を決めるよう聞かれます。アカウントで 1 つだけ決めるもので、あとから変えられます。英小文字と数字で入れます。
- 最後に公開先の URL が出ます。控えておきます。

```
https://ffxiv-spoiler-api.<サブドメイン>.workers.dev
```

以下、この URL を `API` と書きます。

```sh
API=https://ffxiv-spoiler-api.<サブドメイン>.workers.dev    # Windows PowerShell: $API="https://..."
curl "$API/v1/version"     # {"list":1,"config":0,"checkSeconds":60} のような返事が来れば OK
```

## 7. 登録サイト（Pages）を公開する

まず、サイトがサーバーの場所を知るように `site/config.js` を直します。

```js
API_BASE: 'https://ffxiv-spoiler-api.<サブドメイン>.workers.dev',
```

`site/_headers` の `connect-src` も、同じ URL に直します（違う URL のままだと、ブラウザがサーバーへの通信を止めます）。

`EXTENSION_ID` は 9 で入れます（いまは仮のままでかまいません）。

Pages のプロジェクトを作って公開します（`server/` の中から実行します）。

```sh
npx wrangler pages project create ffxiv-spoiler --production-branch main
npx wrangler pages deploy ../site --project-name ffxiv-spoiler --branch main
```

公開先は通常 `https://ffxiv-spoiler.pages.dev` です。
**名前がほかの人に使われていると、`ffxiv-spoiler-xxx.pages.dev` のように後ろに文字が付きます。** 最後に出た URL（`.pages.dev` で終わるもの）を控えます。以下、これを `SITE` と書きます。

> ダッシュボードでは **Workers & Pages** の一覧に `ffxiv-spoiler-api`（Worker）と `ffxiv-spoiler`（Pages）が並びます。

## 8. 公開した URL を拡張機能に入れる

3 か所を直します。

1. `extension/src/shared/config.js`
   ```js
   API_BASE: 'https://ffxiv-spoiler-api.<サブドメイン>.workers.dev',
   SITE_ORIGINS: ['https://ffxiv-spoiler.pages.dev', 'http://localhost:8788'],   // SITE に合わせる
   SITE_URL: 'https://ffxiv-spoiler.pages.dev/',                                  // SITE に合わせる（最後に / ）
   ```
2. `extension/manifest.json` の `externally_connectable.matches`
   ```json
   "matches": ["https://ffxiv-spoiler.pages.dev/*", "http://localhost/*"]
   ```
   （SITE が違う名前になったときだけ書き換えます。ストアに出す版では `http://localhost/*` を消します）
3. `site/config.js` の `API_BASE`（7 で済み）

## 9. 拡張機能を読み込み、ID をサイトに入れる

1. Chrome で `chrome://extensions` を開き、右上の **デベロッパー モード** をオンにします。
2. **パッケージ化されていない拡張機能を読み込む** を押し、このリポジトリの `extension` フォルダを選びます。
3. 拡張機能のカードに出る **ID**（英小文字 32 文字）をコピーします。
4. `site/config.js` の `EXTENSION_ID` をその ID にして、サイトを公開し直します（ストアの ID `gkmobfpmaaikceembihfiiodolkfhdkd` は、もう入れてあります）。
   ```sh
   npx wrangler pages deploy ../site --project-name ffxiv-spoiler --branch main
   ```

> ID は読み込んだフォルダごとに決まります。Chrome ウェブストアで公開すると**別の ID**になるので、公開後にもう一度この手順で入れ直します。

## 10. 動くか確かめる

| 確かめること | やり方 | 期待する結果 |
|---|---|---|
| サーバーが動いている | `curl "$API/v1/version"` | `list` と `config` の版番号が返る |
| 初期リストが入っている | `curl -H "Authorization: Bearer <ADMIN_TOKEN>" "$API/v1/admin/summary"` | `entries` に初期リストの語が並ぶ |
| 拡張機能がサーバーとつながる | ツールバーの傘のアイコン → ポップアップの「今すぐ更新」 | 「最終更新 たった今」になり、みんなの登録の件数が出る |
| サイトと拡張機能がつながる | SITE の `register.html` を開く | 「ストーリーはクリアしましたか？」の確認が出る（「拡張機能が見つかりません」と出たら 9 の ID を見直す） |
| 語一覧 | SITE の「みんなの傘」→「1 語ずつの状態を見る」 | 伏せ字の一覧と件数が出る |
| X で隠れる | X を開き、初期リストの語を含む投稿を探すか、自分で語を登録 | 折りたたまれて「ネタバレの可能性があります」と出る |

開発者として語を足す・消す、遠隔設定や緊急停止を使う方法は README の「サーバー」の節にあります（`$API` と `ADMIN_TOKEN` を使います）。

## 無料プランで足りるか

| 項目 | 無料枠 | このサービスでの目安 |
|---|---|---|
| Workers のリクエスト | 1 日 10 万回 | X を見ている間は 60 秒に 1 回、そのほかも Chrome を開いている間は 15 分に 1 回、確かめに来る。1 人が 1 日に X を 2 時間、Chrome を 8 時間開くなら、約 650 人まで。人が増えたら遠隔設定で間隔を延ばす（`checkSeconds` を 300、`idleSyncMinutes` を 60 にすると約 3,000 人。新しい語や緊急停止が届くまでは、長くて 5 分になる） |
| D1 の読み取り | 1 日 500 万行 | 配布リストは 1 行で返すので余裕あり |
| D1 の書き込み | 1 日 10 万行 | 登録 1 件で数行。匿名 ID ごとに 1 日 50 件、同じ IP アドレスから 1 分に 60 件の上限あり |
| Pages | 無制限（静的ファイル） | 問題なし |

使用量はダッシュボードの **Workers & Pages → ffxiv-spoiler-api → Metrics**（または **Observability**）で見られます。無料枠を超えると、日本時間の朝 9 時まではエラーになるだけで、請求はされません。そのあいだも、拡張機能はそれまでに届いた語で守り続けます（新しい語と登録は、9 時を過ぎてから届きます）。

## 困ったとき

- `wrangler` が Node.js の版が古いと言う → Node.js を 22.19 以上にする（0 を参照）
- `npm run migrate:remote` で `database_id` のエラー → 3 の ID の貼り付けを見直す
- 拡張機能を入れたのに、サイトで「ストアで公開準備中」や「拡張機能を入れる」と出続ける → `site/config.js` の `EXTENSION_ID` と、`manifest.json` の `externally_connectable` に SITE が入っているかを見直し、拡張機能を再読み込みする
- ポップアップの件数が出ない → `extension/src/shared/config.js` の `API_BASE` を見直し、`chrome://extensions` で拡張機能を再読み込みする
- 秘密の値を変えたい → `npx wrangler secret put ADMIN_TOKEN` をもう一度実行（`REPORTER_SALT` は公開後は変えない）

## 片付け（終了日のあと）

仕様 5.7 のとおり、語の配布を終えたらサーバーとデータを消します。入れてある拡張機能は、最後に受け取った語で守り続けます。登録サイト（Pages）は「雨は、あがりました。」の案内として残します（終了日は遠隔設定の `endDate`。初期値は発売から 1 か月後）。

```sh
npx wrangler delete ffxiv-spoiler-api          # Worker を消す
npx wrangler d1 delete ffxiv-spoiler           # データベースを消す（元に戻せない）
```
