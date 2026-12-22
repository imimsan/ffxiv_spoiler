// サイトの設定。公開のときに触るのは EXTENSION_ID と STORE_PUBLIC の 2 つだけ（ストアの URL は ID から作る）。
window.SF_SITE_CONFIG = {
  // 拡張機能の ID。ストアに zip を上げた時点で決まる（まだ公開はされない）。
  // 開発中は chrome://extensions に表示される ID を入れる（manifest に "key" を入れると固定できる）。
  EXTENSION_ID: 'REPLACE_WITH_EXTENSION_ID',
  // 審査に通って、だれでもストアから入れられるようになったら true にする。
  // false の間は「拡張機能を入れる」を出さず、「公開準備中」と出す（審査中のストアのページは開けないため）。
  STORE_PUBLIC: false,
  // アーリーアクセスの日・発売日・提供の終わり。サーバーの遠隔設定（/v1/config）が読めれば、そちらを使う。
  // 終わったあとはサーバーがなくなるので、ここの日付で「提供を終えました」に切り替わる。
  EARLY_AT: '2027-02-19T00:00:00+09:00',
  RELEASE_AT: '2027-02-23T00:00:00+09:00',
  END_AT: '2027-03-23T00:00:00+09:00',
  // 共有サーバー（語一覧の取得に使う。拡張機能の SF.CONFIG.API_BASE と同じ）
  API_BASE: 'https://ffxiv-spoiler-api.spoiler-umbrella.workers.dev',
};
