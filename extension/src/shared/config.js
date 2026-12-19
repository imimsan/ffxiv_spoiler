// 拡張機能の設定値。公開前に API_BASE / SITE_ORIGIN を本番の URL に置き換える。
(function (root) {
  const SF = root.SF || (root.SF = {});
  SF.CONFIG = Object.freeze({
    // 名前は branding.json で決める（npm run build:brand で brand.js を作る）
    APP_NAME: SF.BRAND ? SF.BRAND.name : '',
    // Cloudflare Workers の URL（server/ をデプロイした先）
    API_BASE: 'https://ffxiv-spoiler-api.example.workers.dev',
    // 外部登録サイト（site/ をデプロイした先）。manifest の externally_connectable と合わせる
    SITE_ORIGINS: ['https://ffxiv-spoiler.pages.dev', 'http://localhost:8788'],
    SITE_URL: 'https://ffxiv-spoiler.pages.dev/',
    // 配布リストの取得間隔（分）。無料枠に収めるため 15 分（仕様 2.13）
    SYNC_MINUTES: 15,
    // 1 日の送信上限（手元でも数える。サーバー側でも制限する。仕様 5.2）
    DAILY_LIMIT: 50,
    DEFAULT_LEVEL: 3,
  });
  SF.LEVELS = Object.freeze([
    { value: 0, label: 'オフ', desc: '何もしない（クリア済み）' },
    { value: 1, label: 'レベル 1', desc: 'ネタバレ確定語を含む投稿とトレンド欄を隠す' },
    { value: 2, label: 'レベル 2', desc: '＋ FF14 関連語を含む投稿を隠す' },
    { value: 3, label: 'レベル 3（標準）', desc: '＋ FF14 勢の画像・動画をぼかす' },
    { value: 4, label: 'レベル 4', desc: '＋ FF14 勢の投稿を全部隠す' },
    { value: 5, label: 'レベル 5', desc: '＋ すべての投稿の画像・動画をぼかす' },
  ]);
})(globalThis);
