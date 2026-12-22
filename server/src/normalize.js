// extension/src/shared/normalize.js と同じ処理（テストで一致を確認している）。
export function hiraToKata(s) {
  return s.replace(/[\u3041-\u3096\u309d\u309e]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

export function normalize(text) {
  if (!text) return '';
  const s = String(text);
  const nfkc = (s.length > 400 ? s.replace(/(\p{M}{8})\p{M}+/gu, '$1') : s).normalize('NFKC');
  return hiraToKata(nfkc.toLowerCase()).replace(/\s+/gu, '').normalize('NFC');
}

export const MIN_USER_WORD_LENGTH = 3;
export const MAX_WORD_LENGTH = 60;
