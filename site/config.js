// サイトの設定。公開のときに触るのは EXTENSION_ID と STORE_PUBLIC の 2 つだけ（ストアの URL は ID から作る）。
window.SF_SITE_CONFIG = {
  // 拡張機能の ID（ストアの「ネタバレよけ傘」。版を上げても変わらない）。
  // 手で読み込んだ拡張機能の ID は別になるが、ポップアップの「登録ページ」から開けば、サイトがその ID を覚える。
  EXTENSION_ID: 'gkmobfpmaaikceembihfiiodolkfhdkd',
  // サイトから案内してよい版がストアに出ているか（0.3.3 が 2026-12-23 に公開された）。
  // false にすると「拡張機能を入れる」を出さず、「公開準備中」と出す。
  STORE_PUBLIC: true,
  // アーリーアクセスの日・発売日・提供の終わり。サーバーの遠隔設定（/v1/config）が読めれば、そちらを使う。
  // 終わったあとはサーバーがなくなるので、ここの日付で「提供を終えました」に切り替わる。
  EARLY_AT: '2027-02-19T00:00:00+09:00',
  RELEASE_AT: '2027-02-23T00:00:00+09:00',
  END_AT: '2027-03-23T00:00:00+09:00',
  // 共有サーバー（語一覧の取得に使う。拡張機能の SF.CONFIG.API_BASE と同じ）
  API_BASE: 'https://ffxiv-spoiler-api.spoiler-umbrella.workers.dev',
};
