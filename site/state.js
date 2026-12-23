// 4 つのページで共通の出し分け。<head> で読み、描く前に html へ印を付ける（読み込み中にボタンが入れ替わらないように）。
//   data-phase: before（アーリーアクセスの前） / live（始まったあと） / ended（提供が終わった）
//   data-cta:   install（入れられる） / wait（ストア公開前） / phone（スマホ・タブレット） / connected（つながった） / ended
// 見せ分けは CSS のクラス（on-install・on-wait・on-phone・on-connected・on-ended・phase-before・phase-live）で行う。
// 遠隔設定の日付を読んで data-phase が変わったら、window に sf-phase を知らせる（register.js・rain.js が画面を替える）。
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const root = document.documentElement;
  const ua = navigator.userAgent;
  const phone =
    /Android|iPhone|iPod|iPad|Mobile/i.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || // iPad は Mac と名乗る
    !!(navigator.userAgentData && navigator.userAgentData.mobile);
  const idOk = /^[a-p]{32}$/.test(cfg.EXTENSION_ID);
  const storeReady = idOk && cfg.STORE_PUBLIC === true;
  const DAY = 86400000;
  let early = Date.parse(cfg.EARLY_AT);
  let release = Date.parse(cfg.RELEASE_AT);
  let end = Date.parse(cfg.END_AT);
  let connected = false;

  function phase(now = Date.now()) {
    return now >= end ? 'ended' : now >= early ? 'live' : 'before';
  }
  // 日数の言い方はポップアップ（daysText）とそろえる
  function dayText(now = Date.now()) {
    if (now >= end) return '';
    if (now < early) return `アーリーアクセスまで${phone ? '' : 'あと'} ${Math.ceil((early - now) / DAY)} 日`;
    if (now < early + DAY) return 'アーリーアクセスは今日から';
    if (now < release) return `アーリーアクセス中${phone ? '' : `・発売まであと ${Math.ceil((release - now) / DAY)} 日`}`;
    return `発売から ${Math.floor((now - release) / DAY) + 1} 日目`;
  }
  function apply() {
    const p = phase();
    root.dataset.phase = p;
    root.dataset.cta = p === 'ended' ? 'ended' : connected ? 'connected' : phone ? 'phone' : storeReady ? 'install' : 'wait';
    root.toggleAttribute('data-soon', !storeReady); // スマホにも「ストアで公開準備中」と出すため
    // 終わったあとは「雨上がり」の明るい景色にする
    if (p === 'ended') root.dataset.theme = 'light';
    else delete root.dataset.theme;
    // スマホのブラウザの上の帯の色も、景色に合わせる
    const bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.content = p === 'ended' ? '#f1f4fb' : '#0b0f2a';
    document.querySelectorAll('[data-day]').forEach((e) => (e.textContent = dayText()));
  }
  if (phone) root.dataset.phone = '';
  apply();

  function ready() {
    apply();
    const url = idOk ? `https://chromewebstore.google.com/detail/${cfg.EXTENSION_ID}` : '';
    document.querySelectorAll('[data-store]').forEach((e) => (url ? (e.href = url) : e.removeAttribute('href')));

    // メニュー（スマホ）: もう一度押す・Esc・外を押す・項目を選ぶ、で閉じる
    const btn = document.getElementById('menu-btn');
    const nav = document.getElementById('nav');
    if (btn && nav) {
      const set = (open) => {
        nav.classList.toggle('open', open);
        btn.setAttribute('aria-expanded', String(open));
        btn.setAttribute('aria-label', open ? 'メニューを閉じる' : 'メニュー');
      };
      btn.addEventListener('click', () => set(!nav.classList.contains('open')));
      nav.addEventListener('click', (e) => e.target.closest('a') && set(false));
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && nav.classList.contains('open')) {
          set(false);
          btn.focus();
        }
      });
      document.addEventListener('pointerdown', (e) => {
        if (nav.classList.contains('open') && !e.target.closest('.top')) set(false);
      });
    }

    // 「パソコンに送る」: スマホでは共有の画面（AirDrop・LINE・メールなど）を開く。使えなければ URL をコピーし、
    // それもできなければ URL を文字で出す。結果は、押したボタンと同じカードの中に出す（ページの上に出しても見えない）
    document.querySelectorAll('[data-send]').forEach((b) =>
      b.addEventListener('click', async () => {
        const url = location.origin + location.pathname;
        if (phone && navigator.share) {
          try {
            await navigator.share({ title: document.title, url });
            return;
          } catch (e) {
            if (e && e.name === 'AbortError') return;
          }
        }
        const ok = await copyText(url);
        const where = phone ? '自分あてに送って、パソコンの Chrome・Edge で開いてください。' : 'Chrome か Edge のアドレス欄に貼って開いてください。';
        say(b, '[data-sent]', ok ? `コピーしました。${where}` : `パソコンの Chrome・Edge で開いてください: ${url}`);
      })
    );
    // 言葉のコピー（スマホの X に入れるミュートの言葉）
    document.querySelectorAll('[data-copy]').forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await copyText(b.dataset.copy);
        b.classList.toggle('done', ok);
        say(b, '[data-said]', ok ? `「${b.dataset.copy}」をコピーしました` : `コピーできませんでした。X アプリに「${b.dataset.copy}」と入力してください`);
        setTimeout(() => b.classList.remove('done'), 1600);
      })
    );
  }

  // 知らせの置き場所は、ボタンから外側へたどって最初に見つかったもの。空のまま置いてあるので、読み上げにも届く
  function say(b, sel, text) {
    for (let p = b.parentElement; p; p = p.parentElement) {
      const out = p.querySelector(sel);
      if (!out) continue;
      out.textContent = text;
      return;
    }
  }
  // 許可がなくて Clipboard API が使えないブラウザ（アプリ内ブラウザなど）では、昔ながらの方法でコピーする
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const t = document.createElement('textarea');
      t.value = text;
      t.readOnly = true;
      t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      const had = document.activeElement;
      document.body.appendChild(t);
      t.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (e2) {}
      t.remove();
      if (had && had.focus) had.focus({ preventScroll: true });
      return ok;
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();

  // 発売日・終わりの日を遠隔設定に合わせる（読めなければ config.js の日付のまま）
  fetch(`${cfg.API_BASE}/v1/config`)
    .then((r) => r.json())
    .then((d) => {
      const c = (d && d.config) || {};
      const was = phase();
      if (!Number.isNaN(Date.parse(c.earlyAccessDate))) early = Date.parse(c.earlyAccessDate);
      if (!Number.isNaN(Date.parse(c.releaseDate))) release = Date.parse(c.releaseDate);
      if (!Number.isNaN(Date.parse(c.endDate))) end = Date.parse(c.endDate);
      apply();
      if (phase() !== was) dispatchEvent(new Event('sf-phase'));
    })
    .catch(() => {});

  window.SF_STATE = {
    phone,
    storeReady,
    get phase() {
      return phase();
    },
    setConnected() {
      connected = true;
      apply();
    },
  };
})();
