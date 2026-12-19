// 本文・語の表記をそろえる（仕様 2.3 前処理 / 5.1 表記ゆれ）。
// 全角/半角 → NFKC、英字の大小 → 小文字、ひらがな → カタカナ、空白 → 除去。
// サーバー側 (server/src/normalize.js) と同じ結果になることをテストで確認している。
(function (root) {
  const SF = root.SF || (root.SF = {});

  function hiraToKata(s) {
    return s.replace(/[\u3041-\u3096\u309d\u309e]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) + 0x60)
    );
  }

  function normalize(text) {
    if (!text) return '';
    return hiraToKata(String(text).normalize('NFKC').toLowerCase()).replace(/\s+/gu, '');
  }

  // 利用者が登録できる最小文字数（2 文字以下は開発者のみ。仕様 5.1）
  SF.MIN_USER_WORD_LENGTH = 3;
  SF.MAX_WORD_LENGTH = 60;

  SF.normalize = normalize;
  SF.hiraToKata = hiraToKata;
})(globalThis);
