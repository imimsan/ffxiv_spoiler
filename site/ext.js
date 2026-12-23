// 拡張機能とのやりとり（トップと登録ページで共通）。
// サイトから拡張機能へは Chrome の externally_connectable で話しかける。話しかけるには拡張機能の ID が要る。
//   - 本番の ID は config.js の EXTENSION_ID（ストアに上げると決まる）
//   - それより前や、手元で読み込んだ拡張機能では ID が違うので、拡張機能が開くリンクの「#ext=<ID>」でも受け取る
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const ID_RE = /^[a-p]{32}$/;
  const KEY = 'sf-ext-id';

  function storedId() {
    try {
      return localStorage.getItem(KEY) || '';
    } catch (e) {
      return '';
    }
  }

  // リンクで渡された ID を覚え、アドレス欄からは消す（共有したリンクに残らないように）
  (function takeIdFromHash() {
    const m = location.hash.match(/(?:^#|&)ext=([a-p]{32})(?:&|$)/);
    if (!m) return;
    try {
      localStorage.setItem(KEY, m[1]);
    } catch (e) {}
    const rest = location.hash.replace(/(^#|&)ext=[a-p]{32}/, '$1').replace(/^#&/, '#').replace(/&$/, '');
    history.replaceState(null, '', location.pathname + location.search + (rest === '#' ? '' : rest));
  })();

  // 開いたままのページに #ext= が付いたときも読み直す
  addEventListener('hashchange', () => {
    if (/(?:^#|&)ext=[a-p]{32}/.test(location.hash)) location.reload();
  });

  // 試す ID の順: 本番の ID → リンクで受け取った ID
  function ids() {
    const out = [];
    if (ID_RE.test(cfg.EXTENSION_ID)) out.push(cfg.EXTENSION_ID);
    const s = storedId();
    if (ID_RE.test(s) && !out.includes(s)) out.push(s);
    return out;
  }

  let activeId = null;

  function send(id, msg, timeout = 1500) {
    return new Promise((resolve) => {
      if (!window.chrome || !chrome.runtime || !chrome.runtime.sendMessage) return resolve(null);
      // timeout は、つながるかを調べるときだけ使う（登録は語の数だけ時間がかかるので待ち切る）
      const timer = timeout ? setTimeout(() => resolve(null), timeout) : null;
      try {
        chrome.runtime.sendMessage(id, msg, (res) => {
          if (timer) clearTimeout(timer);
          if (chrome.runtime.lastError) return resolve(null);
          resolve(res || null);
        });
      } catch (e) {
        if (timer) clearTimeout(timer);
        resolve(null);
      }
    });
  }

  function call(msg) {
    return activeId ? send(activeId, msg, 0) : Promise.resolve(null);
  }

  /**
   * いまの状態を調べる。戻り値の state:
   *   'connected'    つながった（pong に強さなど）
   *   'unsupported'  パソコンの Chrome・Edge ではない（スマホなど）
   *   'blocked'      拡張機能は入っているようだが、このページとつながらない
   *   'missing'      拡張機能が見つからない
   */
  async function detect() {
    for (const id of ids()) {
      const pong = await send(id, { type: 'ping' });
      if (pong && pong.ok) {
        activeId = id;
        if (window.SF_STATE) SF_STATE.setConnected();
        return { state: 'connected', pong };
      }
    }
    const ua = navigator.userAgent;
    const mobile = window.SF_STATE ? SF_STATE.phone : /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const chromium = !!(navigator.userAgentData && navigator.userAgentData.brands) || /Chrome\//.test(ua);
    if (mobile || !chromium) return { state: 'unsupported' };
    // chrome.runtime がページに見えているのは、このサイトに話しかけてよいと書いた拡張機能が入っているとき
    if (window.chrome && chrome.runtime && chrome.runtime.sendMessage) return { state: 'blocked' };
    return { state: 'missing' };
  }

  window.SF_EXT = {
    detect,
    call,
    // ストアから入れられるようになる前（ID が決まっていない・審査中）は false
    storeReady: !!(window.SF_STATE && SF_STATE.storeReady),
  };
})();
