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
  // 強さの説明はここ 1 か所から作る（ポップアップ・ようこそ・設定。仕様 2.23）。
  // name: 3 つの呼び名（2・4 はなし）、short: 3 つを並べて選ぶときの説明（＋ は、ひとつ前の呼び名に足すもの）、long: くわしい説明
  SF.LEVELS = Object.freeze([
    { value: 0, label: 'オフ', name: 'オフ', long: '何も隠しません。' },
    { value: 1, label: 'レベル 1', name: 'ゆるめ', short: 'ネタバレ語の投稿と、トレンド欄', long: 'ネタバレとして登録された語を含む投稿と、トレンド欄を隠します。' },
    { value: 2, label: 'レベル 2', name: '', long: 'ネタバレ語・FF14の話題の語を含む投稿と、トレンド欄を隠します。' },
    { value: 3, label: 'レベル 3（標準）', name: 'ふつう', short: '＋FF14の話題の投稿と、FF14をしている人の画像・動画', long: 'ネタバレ語・FF14の話題の語を含む投稿と、トレンド欄を隠します。FF14をプレイしている人の画像と動画も隠します。' },
    { value: 4, label: 'レベル 4', name: '', long: 'レベル 3 に加えて、FF14をプレイしている人の投稿をまるごと隠します。' },
    { value: 5, label: 'レベル 5', name: 'がっちり', short: '＋FF14をしている人の投稿すべてと、全員の画像・動画', long: 'FF14をプレイしている人の投稿をまるごと隠し、だれの投稿でも画像と動画を隠します。ネタバレ語・FF14の話題の語を含む投稿とトレンド欄も隠します。' },
  ]);

  // いまの強さで隠すもの（ポップアップの一覧）。2 つずつ 3 段で、1 段が「ゆるめ・ふつう・がっちり」の 1 つぶん（min: 隠しはじめる強さ）
  SF.COVERAGE = Object.freeze([
    { min: 1, text: 'ネタバレ語の投稿' },
    { min: 1, text: 'トレンド欄' },
    { min: 2, text: 'FF14の話題の投稿' },
    { min: 3, text: 'FF14 勢の画像・動画' },
    { min: 4, text: 'FF14 勢の投稿すべて' },
    { min: 5, text: '全員の画像・動画' },
  ]);

  // 強さの呼び名。2・4 には名前がないので数字で言う
  SF.levelName = (v) => (SF.LEVELS.find((l) => l.value === v) || {}).name || `レベル ${v}`;

  // 先の時刻を短く言う: 「15:20」「あしたの 6:00」「2/19(金)」
  SF.timeText = function (t, now = Date.now()) {
    const d = new Date(t);
    const midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);
    const dayAfter = new Date(midnight);
    dayAfter.setDate(dayAfter.getDate() + 2);
    const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (d.toDateString() === midnight.toDateString()) return hm;
    if (t < dayAfter.getTime()) return `あしたの ${hm}`;
    return SF.dateText(t);
  };
  // 日付だけ: 「2/19(金)」
  SF.dateText = function (t) {
    const d = new Date(t);
    return `${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]})`;
  };
})(globalThis);
