// 配布・保存時の軽い難読化（仕様 2.5）。秘匿ではなく「うっかり目に入らない」ためのもの。
// UTF-8 の JSON を base64 にする。
(function (root) {
  const SF = root.SF || (root.SF = {});

  function encode(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  }

  function decode(b64, fallback) {
    if (!b64) return fallback;
    try {
      const bin = atob(b64);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) {
      return fallback;
    }
  }

  SF.encode = encode;
  SF.decode = decode;
})(globalThis);
