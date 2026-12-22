// ありふれた言葉かどうか。拡張機能の src/shared/common-words.js と同じ見分け方で、同じ見本を使う（テストで一致を確認している）。
// 見本は globalThis.SF の EVERYDAY（文）・EVERYDAY_WORDS（語）・EVERYDAY_UI（X の画面の言葉）に入る（拡張機能の普通のスクリプトなので、読み込むだけでよい）
import '../../extension/src/data/everyday.js';
import { normalize } from './normalize.js';

const EVERYDAY_MIN = 3; // この数以上の文に出てくる言葉は、ありふれた言葉とみなす

// 記号・絵文字・見えない文字を取った形（「#FF14」→「ff14」）
export const bareWord = (value) => normalize(value).normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
// 投稿に当てるときは、小さいかなと伸ばす字のちがいも無視する（拡張機能の judge.js の fold）。見分けるときも、同じだけそろえてから比べる
const SMALL = 'ァィゥェォッャュョヮヵヶ';
const LARGE = 'アイウエオツヤユヨワカケ';
const loose = (value) => bareWord(value).replace(/[ァィゥェォッャュョヮヵヶ]/g, (c) => LARGE[SMALL.indexOf(c)]).replace(/ー/g, '');

// 見本をそろえる処理（十数ミリ秒）は、起動のときに済ませておく。無料プランでは 1 回の要求に使える計算時間が 10 ミリ秒しかない
const { EVERYDAY, EVERYDAY_WORDS, EVERYDAY_UI } = globalThis.SF;
const lines = EVERYDAY.split('\n').map(loose);
const words = EVERYDAY_WORDS.split(/\s+/).concat(EVERYDAY_UI.split('\n')).map(loose);

export function isEveryday(value) {
  if (!normalize(value)) return false;
  const v = loose(value);
  if (!v || /^\p{N}+$/u.test(v)) return true; // 記号・絵文字・数字だけ
  if (/^(.)\1*$/u.test(v)) return true; // 同じ字のくり返しだけ（wwww・ああああ）
  if (/^[a-z0-9]{1,3}$/.test(v)) return true; // 3 文字までの英数字
  if (words.some((w) => w.includes(v))) return true; // その一部でも（「ラスト」は「イラスト」のある投稿をぜんぶ隠す）
  let n = 0;
  for (const t of lines) if (t.includes(v) && ++n >= EVERYDAY_MIN) return true;
  return false;
}
