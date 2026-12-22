// ありふれた言葉かどうかを見分ける（background.js から使う。X のページでは動かさない）。
// 固有名詞は、ふだんの文にはまず出てこない。だから、見本の文 330 あまりと、ありふれた言葉の一覧（data/everyday.js）の
// どこかにそのまま出てくるかどうかで見分けられる。
// server/src/everyday.js は、これと同じ見分け方（テストで一致を確認している）
(function (root) {
  const SF = root.SF || (root.SF = {});
  let samples = null;
  // 記号・絵文字・見えない文字を取った形（「#FF14」→「ff14」）
  const bareWord = (value) => SF.normalize(value).replace(/[^\p{L}\p{N}]/gu, '');
  // 投稿に当てるときは、小さいかなと伸ばす字のちがいも無視する（judge.js の fold）。
  // 「#エンディング」「楽しみ♪」は「エンディング」「楽しみ」と同じ投稿を隠すので、見分けるときも同じだけそろえてから比べる
  const SMALL = 'ァィゥェォッャュョヮヵヶ';
  const LARGE = 'アイウエオツヤユヨワカケ';
  const loose = (value) => bareWord(value).replace(/[ァィゥェォッャュョヮヵヶ]/g, (c) => LARGE[SMALL.indexOf(c)]).replace(/ー+/g, 'ー');
  // 見本は、伸ばす字のある形とない形の両方（「ラメン」は「ラーメン」の投稿を隠す）。登録する言葉の途中の「ー」は取らない:
  // 「ゼーン」は「プレゼント」を隠さないのに、取ると「ゼン」になって、名前がありふれた言葉に見える
  const sample = (value) => `${loose(value)}\n${loose(value).replace(/ー/g, '')}`;
  function isEveryday(value) {
    if (!SF.normalize(value)) return false;
    const v = loose(value).replace(/(...)ー$/u, '$1'); // 「ラスボスー」
    if (!v || /^\p{N}+$/u.test(v)) return true; // 記号・絵文字・数字だけ
    if (/^(.)\1*$/u.test(v)) return true; // 同じ字のくり返しだけ（wwww・ああああ）
    if (/^[a-z0-9]{1,3}$/.test(v)) return true; // 3 文字までの英数字（rt・www・com など）
    if (!samples) samples = `${SF.EVERYDAY || ''}\n${SF.EVERYDAY_UI || ''}\n${(SF.EVERYDAY_WORDS || '').replace(/\s+/g, '\n')}`.split('\n').map(sample).join('\n');
    return samples.includes(v); // 見本の一部でも（「ラスト」は「イラスト」のある投稿をぜんぶ隠す）
  }
  SF.isEveryday = isEveryday;
  SF.bareWord = bareWord;
})(globalThis);
