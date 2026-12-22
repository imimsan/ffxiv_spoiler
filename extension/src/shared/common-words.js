// ありふれた言葉かどうかを見分ける（background.js から使う。X のページでは動かさない）。
// 固有名詞は、ふだんの文にはまず出てこない。だから「ふだんの文 300 件あまりのうち、いくつに出てくるか」で見分けられる。
// server/src/everyday.js は、これと同じ見分け方（テストで一致を確認している）
(function (root) {
  const SF = root.SF || (root.SF = {});
  const EVERYDAY_MIN = 3; // この数以上の文に出てくる言葉は、ありふれた言葉とみなす
  let lines = null;
  let words = null;
  // 記号・絵文字・見えない文字を取った形（「#FF14」→「ff14」）
  const bareWord = (value) => SF.normalize(value).normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
  // 投稿に当てるときは、小さいかなと伸ばす字のちがいも無視する（judge.js の fold）。
  // 「#エンディング」「楽しみ♪」は「エンディング」「楽しみ」と同じ投稿を隠すので、見分けるときも同じだけそろえてから比べる
  const SMALL = 'ァィゥェォッャュョヮヵヶ';
  const LARGE = 'アイウエオツヤユヨワカケ';
  const loose = (value) => bareWord(value).replace(/[ァィゥェォッャュョヮヵヶ]/g, (c) => LARGE[SMALL.indexOf(c)]).replace(/ー/g, '');
  function isEveryday(value) {
    if (!SF.normalize(value)) return false;
    const v = loose(value);
    if (!v || /^\p{N}+$/u.test(v)) return true; // 記号・絵文字・数字だけ
    if (/^(.)\1*$/u.test(v)) return true; // 同じ字のくり返しだけ（wwww・ああああ）
    if (/^[a-z0-9]{1,3}$/.test(v)) return true; // 3 文字までの英数字（rt・www・com など）
    if (!words) words = (SF.EVERYDAY_WORDS || '').split(/\s+/).concat((SF.EVERYDAY_UI || '').split('\n')).map(loose);
    if (words.some((w) => w.includes(v))) return true; // その一部でも（「ラスト」は「イラスト」のある投稿をぜんぶ隠す）
    if (!lines) lines = (SF.EVERYDAY || '').split('\n').map(loose);
    let n = 0;
    for (const t of lines) if (t.includes(v) && ++n >= EVERYDAY_MIN) return true;
    return false;
  }
  SF.isEveryday = isEveryday;
  SF.bareWord = bareWord;
})(globalThis);
