// 名前を差し込む（brand.js の後に読む）
document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = window.SF_BRAND.name));
document.title = `${document.title} | ${window.SF_BRAND.name}`;
