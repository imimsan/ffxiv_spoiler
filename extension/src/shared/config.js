// 拡張機能の設定値。ストアに出す zip は tools/build-zip.mjs で作る（localhost の項目を外す）。
(function (root) {
  const SF = root.SF || (root.SF = {});
  SF.CONFIG = Object.freeze({
    // 名前は branding.json で決める（npm run build:brand で brand.js を作る）
    APP_NAME: SF.BRAND ? SF.BRAND.name : '',
    // Cloudflare Workers の URL（server/ をデプロイした先）
    API_BASE: 'https://ffxiv-spoiler-api.spoiler-umbrella.workers.dev',
    // 外部登録サイト（site/ をデプロイした先）。manifest の externally_connectable と合わせる
    SITE_ORIGINS: ['https://ffxiv-spoiler.pages.dev', 'http://localhost:8788'],
    SITE_URL: 'https://ffxiv-spoiler.pages.dev/',
    // 1 日の送信上限（手元でも数える。サーバー側でも制限する。仕様 5.2）
    DAILY_LIMIT: 50,
  });
  // label: 一覧用の名前、desc: 1 行の差分、long: 選んだときに出す説明
  SF.LEVELS = Object.freeze([
    { value: 0, label: 'オフ', desc: '何もしない（クリア済み）', long: '何も隠しません。ストーリーをクリアした人向けです。' },
    { value: 1, label: 'レベル 1', desc: 'ネタバレ確定語を含む投稿とトレンド欄を隠す', long: 'ネタバレ確定語を含む投稿と、トレンド欄を隠します。' },
    { value: 2, label: 'レベル 2', desc: '＋ FF14 関連語を含む投稿を隠す', long: '確定語・FF14 関連語を含む投稿と、トレンド欄を隠します。' },
    { value: 3, label: 'レベル 3（標準）', desc: '＋ FF14 勢の画像・動画をぼかす', long: '確定語・FF14 関連語を含む投稿を隠し、FF14 勢の画像と動画をぼかします。トレンド欄も隠します。' },
    { value: 4, label: 'レベル 4', desc: '＋ FF14 勢の投稿を全部隠す', long: 'レベル 3 に加えて、FF14 勢の投稿を丸ごと隠します。' },
    { value: 5, label: 'レベル 5', desc: '＋ すべての投稿の画像・動画をぼかす', long: 'レベル 4 に加えて、だれの投稿でも画像と動画をぼかします。' },
  ]);
})(globalThis);
