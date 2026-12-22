// ありふれた言葉かどうか。拡張機能の src/shared/common-words.js と同じ見分け方で、同じ見本の文を使う（テストで一致を確認している）。
// 見本は globalThis.SF.EVERYDAY（文）と SF.EVERYDAY_WORDS（語）に入る（拡張機能の普通のスクリプトなので、読み込むだけでよい）
import '../../extension/src/data/everyday.js';
import { normalize } from './normalize.js';

const EVERYDAY_MIN = 3; // この数以上の文に出てくる言葉は、ありふれた言葉とみなす
// 見本をそろえる処理（数ミリ秒）は、起動のときに済ませておく。無料プランでは 1 回の要求に使える計算時間が 10 ミリ秒しかない
const lines = globalThis.SF.EVERYDAY.split('\n').map(normalize).filter(Boolean);
const words = new Set(globalThis.SF.EVERYDAY_WORDS.split(/\s+/).map(normalize).filter(Boolean));

export function isEveryday(value) {
  const v = normalize(value);
  if (!v) return false;
  if (/^[\p{N}\p{P}\p{S}]+$/u.test(v)) return true; // 数字・記号だけ
  if (/^[a-z0-9]{1,3}$/.test(v)) return true; // 3 文字までの英数字
  if (words.has(v)) return true;
  let n = 0;
  for (const t of lines) if (t.includes(v) && ++n >= EVERYDAY_MIN) return true;
  return false;
}
