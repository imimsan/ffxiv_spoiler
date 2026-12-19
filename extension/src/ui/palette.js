// 色の切り替え（ライト・ダーク・パステルブルー・パステルピンク）。ポップアップ・ようこそ・設定で共通。
// 設定は chrome.storage の settings.palette。<head> で読み込み、ちらつかないよう前回の色を先に付ける。
(function (root) {
  const SF = root.SF || (root.SF = {});
  const CACHE = 'sf-palette';

  // ライト・ダークはパステルでない元の見た目。パステルの 2 つはいつも淡い色（パソコンのダークモードには合わせない）
  SF.PALETTES = Object.freeze([
    { value: 'light', label: 'ライト' },
    { value: 'dark', label: 'ダーク' },
    { value: 'blue', label: 'パステルブルー' },
    { value: 'pink', label: 'パステルピンク' },
  ]);
  SF.DEFAULT_PALETTE = 'blue';
  SF.normalizePalette = (p) => (SF.PALETTES.some((x) => x.value === p) ? p : SF.DEFAULT_PALETTE);

  if (typeof document === 'undefined' || typeof chrome === 'undefined' || !chrome.storage) return;

  const html = document.documentElement;
  const listeners = new Set();
  function apply(p) {
    const v = SF.normalizePalette(p);
    html.dataset.palette = v;
    try {
      localStorage.setItem(CACHE, v);
    } catch (e) {
      // 保存できなくても色は付いている
    }
    listeners.forEach((fn) => fn(v));
  }
  try {
    html.dataset.palette = SF.normalizePalette(localStorage.getItem(CACHE));
  } catch (e) {
    html.dataset.palette = SF.DEFAULT_PALETTE;
  }
  chrome.storage.local.get('settings').then(({ settings }) => apply(settings && settings.palette));
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.settings) apply(ch.settings.newValue && ch.settings.newValue.palette);
  });

  SF.savePalette = async function (p) {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: Object.assign({}, settings, { palette: SF.normalizePalette(p) }) });
  };

  // 色を選ぶボタン。mini はポップアップ用の小さな丸だけの形
  SF.renderPalettePicker = function (box, { mini = false } = {}) {
    box.textContent = '';
    box.className = 'palette' + (mini ? ' mini' : '');
    box.setAttribute('role', 'radiogroup');
    box.setAttribute('aria-label', '色');
    const NS = 'http://www.w3.org/2000/svg';
    const buttons = SF.PALETTES.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'palette-opt';
      b.setAttribute('role', 'radio');
      b.dataset.palette = p.value;
      const sw = document.createElement('span');
      sw.className = 'swatch ' + p.value;
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', 'M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.6 7.9l-1.4-1.4z');
      svg.appendChild(path);
      sw.appendChild(svg);
      b.appendChild(sw);
      if (mini) {
        b.setAttribute('aria-label', p.label);
        b.title = p.label;
      } else {
        b.appendChild(document.createTextNode(p.label));
      }
      b.addEventListener('click', () => {
        apply(p.value); // すぐ見た目を変え、保存は後から
        SF.savePalette(p.value);
      });
      b.addEventListener('keydown', (ev) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) return;
        ev.preventDefault();
        const i = buttons.indexOf(b);
        const next = buttons[(i + (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? buttons.length - 1 : 1)) % buttons.length];
        next.focus();
        next.click();
      });
      box.appendChild(b);
      return b;
    });
    const draw = (v) =>
      buttons.forEach((b) => {
        const on = b.dataset.palette === v;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      });
    draw(html.dataset.palette);
    listeners.add(draw);
  };
})(globalThis);
