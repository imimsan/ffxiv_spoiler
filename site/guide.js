// 使い方ガイド（仕様 2.22）。名前・メニュー・配布に要る人数を差し込むだけ
(function () {
  const cfg = window.SF_SITE_CONFIG;
  const brand = window.SF_BRAND || {};
  const $ = (id) => document.getElementById(id);
  document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = brand.name));
  document.querySelectorAll('[data-brand-en]').forEach((e) => (e.textContent = brand.nameEn || ''));
  document.querySelectorAll('[data-store]').forEach((e) => (e.href = cfg.STORE_URL));
  document.title = `使い方ガイド | ${brand.name}`;
  $('menu-btn').addEventListener('click', () => {
    const open = $('nav').classList.toggle('open');
    $('menu-btn').setAttribute('aria-expanded', String(open));
  });
  fetch(`${cfg.API_BASE}/v1/entries`)
    .then((r) => r.json())
    .then((d) => {
      const n = (d.addThresholds && d.addThresholds.spoiler) || d.addThreshold;
      if (n) document.querySelectorAll('[data-threshold]').forEach((x) => (x.textContent = String(n)));
    })
    .catch(() => {});
})();
