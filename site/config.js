// 拡張機能の ID。Chrome ウェブストアで公開すると決まる。
// 開発中は chrome://extensions に表示される ID を入れる（manifest に "key" を入れると固定できる）。
window.SF_SITE_CONFIG = {
  EXTENSION_ID: 'REPLACE_WITH_EXTENSION_ID',
  STORE_URL: 'https://chromewebstore.google.com/',
  // 共有サーバー（語一覧の取得に使う。拡張機能の SF.CONFIG.API_BASE と同じ）
  API_BASE: 'https://ffxiv-spoiler-api.spoiler-umbrella.workers.dev',
};
