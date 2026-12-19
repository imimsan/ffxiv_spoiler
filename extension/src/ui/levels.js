// レベル選択の部品（ポップアップ・ようこそ・設定で共通）
(function (root) {
  const SF = root.SF || (root.SF = {});

  SF.renderLevelPicker = function (box, level, onChange, { recommend = false } = {}) {
    box.textContent = '';
    const name = 'level-' + Math.random().toString(36).slice(2, 8);
    for (const l of SF.LEVELS) {
      const label = document.createElement('label');
      label.className = 'level' + (l.value === level ? ' on' : '');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.value = String(l.value);
      input.checked = l.value === level;
      input.addEventListener('change', () => onChange(l.value));
      const title = document.createElement('span');
      title.className = 'name';
      title.textContent = l.label;
      if (recommend && l.value === SF.CONFIG.DEFAULT_LEVEL) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'おすすめ';
        title.appendChild(tag);
      }
      const desc = document.createElement('span');
      desc.className = 'desc';
      desc.textContent = l.desc;
      label.append(input, title, desc);
      box.appendChild(label);
    }
  };

  SF.getSettings = async function () {
    const { settings } = await chrome.storage.local.get('settings');
    return Object.assign({ level: SF.CONFIG.DEFAULT_LEVEL, sendMetrics: false }, settings);
  };

  SF.saveSettings = async function (patch) {
    const s = Object.assign(await SF.getSettings(), patch);
    await chrome.storage.local.set({ settings: s });
    return s;
  };
})(globalThis);
