// ありふれた言葉かどうかを見分ける（background.js から使う。X のページでは動かさない）。
// 固有名詞は、ふだんの文にはまず出てこない。だから「ふだんの文 300 件あまりのうち、いくつに出てくるか」で見分けられる
(function (root) {
  const SF = root.SF || (root.SF = {});
  const EVERYDAY_MIN = 3; // この数以上の文に出てくる言葉は、ありふれた言葉とみなす
  let lines = null;
  let words = null;
  function isEveryday(value) {
    const v = SF.normalize(value);
    if (!v) return false;
    if (/^[\p{N}\p{P}\p{S}]+$/u.test(v)) return true; // 数字・記号だけ
    if (/^[a-z0-9]{1,3}$/.test(v)) return true; // 3 文字までの英数字（rt・www・com など）
    if (!words) words = new Set((SF.EVERYDAY_WORDS || '').split(/\s+/).map(SF.normalize));
    if (words.has(v)) return true;
    if (!lines) lines = (SF.EVERYDAY || '').split('\n').map(SF.normalize).filter(Boolean);
    let n = 0;
    for (const t of lines) if (t.includes(v) && ++n >= EVERYDAY_MIN) return true;
    return false;
  }
  SF.isEveryday = isEveryday;
})(globalThis);
