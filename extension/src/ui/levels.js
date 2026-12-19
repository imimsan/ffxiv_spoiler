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
      if (recommend && l.value === SF.DEFAULT_CONFIG.defaultLevel) {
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

  // オフ・1〜5 のボタンで選ぶ形（ポップアップ・設定ページ。デザイン案 A）
  SF.renderLevelSegment = function (box, level, onChange) {
    box.textContent = '';
    const row = document.createElement('div');
    row.className = 'seg';
    row.setAttribute('role', 'radiogroup');
    row.setAttribute('aria-label', '守りの強さ');
    for (const l of SF.LEVELS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn' + (l.value === level ? ' on' : '');
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(l.value === level));
      b.setAttribute('aria-label', l.label);
      b.textContent = l.value === 0 ? 'オフ' : String(l.value);
      b.addEventListener('click', () => onChange(l.value));
      row.appendChild(b);
    }
    const scale = document.createElement('div');
    scale.className = 'seg-scale';
    scale.innerHTML = '<span>ゆるめ</span><span>がっちり</span>';
    const cur = SF.LEVELS.find((l) => l.value === level) || SF.LEVELS[0];
    const title = document.createElement('div');
    title.className = 'seg-title';
    title.textContent = cur.label;
    if (cur.value === SF.DEFAULT_CONFIG.defaultLevel) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'おすすめ';
      title.appendChild(tag);
    }
    const desc = document.createElement('p');
    desc.className = 'seg-desc';
    desc.textContent = cur.long;
    box.append(row, scale, title, desc);
  };

  // 設定を読む。level は実際に使うレベル（自分で選んでいなければ遠隔設定の初期レベル）
  SF.getSettings = async function () {
    const { settings, remoteConfig } = await chrome.storage.local.get(['settings', 'remoteConfig']);
    const config = SF.sanitizeConfig(remoteConfig && remoteConfig.body);
    const s = Object.assign({ sendMetrics: false }, settings);
    return Object.assign(s, { level: SF.effectiveLevel(settings, config), stop: SF.stopState(config), config });
  };

  // 保存する。レベルを選んだら levelChosen を付け、以後は遠隔設定の初期レベルで上書きしない
  SF.saveSettings = async function (patch) {
    const { settings } = await chrome.storage.local.get('settings');
    const next = Object.assign({}, settings, patch);
    if ('level' in patch) next.levelChosen = true;
    await chrome.storage.local.set({ settings: next });
    return SF.getSettings();
  };
})(globalThis);
