// 強さを選ぶ部品と、設定の読み書き（ポップアップ・ようこそ・設定で共通）
(function (root) {
  const SF = root.SF || (root.SF = {});

  // 続けて 2 回押した人の 2 回目が、1 回目で入れ替わった別のボタンに当たることがある（「傘をひらく」の下から、強さのボタンが出てくる など）。
  // 押そうとしたボタンではないので、数えない。押し続けた Enter も、1 回だけ数える
  if (root.document) {
    let first = null;
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (e.detail < 2) first = b;
      else if (b !== first) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.repeat && e.target.closest('button')) e.preventDefault();
    }, true);
  }

  // 3 つの強さ（ゆるめ・ふつう・がっちり）。2 と 4 は「細かく」で選ぶ（ポップアップ・設定。仕様 2.23）
  SF.LEVEL_PRESETS = [1, 3, 5].map((v) => {
    const l = SF.LEVELS.find((x) => x.value === v);
    return { v, name: l.name, desc: l.short };
  });

  /**
   * 並べたボタンから 1 つを選ぶ部品（role="radio"）。矢印キーで動き、Tab で止まるのは選んでいる 1 つだけ。
   * 選ぶたびに描き直すので、この中を操作していたときは、新しく選ばれたボタンにフォーカスを移す
   * @param items [{ v, name, tag?, desc?, label? }]
   * @param key  ボタンに付ける data 属性の名前（試験や CSS の目印）
   */
  SF.renderChoices = function (box, items, value, onPick, { cls = 'preset', key = 'value' } = {}) {
    box.sfPick = onPick;
    const at = items.findIndex((it) => it.v === value);
    // 同じ内容なら描き直さない（操作の途中でボタンが入れ替わると、フォーカスと読み上げがやり直しになる）
    const sig = JSON.stringify([items, at]);
    if (box.sfSig === sig && box.childElementCount) return;
    box.sfSig = sig;
    const using = box.contains(document.activeElement);
    box.textContent = '';
    items.forEach((it, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls + (i === at ? ' on' : '');
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(i === at));
      if (it.label) b.setAttribute('aria-label', it.label);
      b.tabIndex = i === Math.max(at, 0) ? 0 : -1;
      b.dataset[key] = String(it.v);
      const name = document.createElement('b');
      name.textContent = it.name;
      if (it.tag) {
        const tag = document.createElement('em');
        tag.textContent = it.tag;
        name.append(' ', tag);
      }
      b.appendChild(name);
      if (it.desc) {
        const desc = document.createElement('span');
        desc.textContent = it.desc;
        b.appendChild(desc);
      }
      b.addEventListener('click', () => box.sfPick(it.v));
      b.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const to = (i + step + items.length) % items.length;
        box.children[to].focus();
        box.sfPick(items[to].v);
      });
      box.appendChild(b);
    });
    const now = using && box.querySelector('[aria-checked="true"]');
    if (now) now.focus({ preventScroll: true });
  };

  SF.renderLevelPresets = (box, level, onChoose) => SF.renderChoices(box, SF.LEVEL_PRESETS, level, onChoose, { key: 'level' });

  // 1〜5 のボタンで選ぶ形。数字だけを並べ、呼び名は下の説明と読み上げ用の aria-label に入れる。
  // 「オフ」はここに置かない（傘を閉じるのは、いつまで閉じるかを選べるポップアップの傘だけ）
  SF.renderLevelSegment = function (box, level, onChange) {
    let row = box.querySelector('.seg');
    let desc = box.querySelector('.seg-desc');
    if (!row) {
      row = document.createElement('div');
      row.className = 'seg';
      row.setAttribute('role', 'radiogroup');
      row.setAttribute('aria-label', '守りの強さ');
      desc = document.createElement('p');
      desc.className = 'seg-desc';
      box.replaceChildren(row, desc);
    }
    const items = SF.LEVELS.filter((l) => l.value > 0).map((l) => ({ v: l.value, name: String(l.value), label: `${l.value} ${l.name}` }));
    SF.renderChoices(row, items, level, onChange, { cls: 'seg-btn', key: 'level' });
    // ボタンの下には、いまの強さの呼び名と説明だけを出す（ガラスのデザイン。2026-12-21）
    const now = SF.LEVELS.find((l) => l.value === level) || SF.LEVELS[0];
    const name = document.createElement('b');
    name.textContent = now.name;
    desc.replaceChildren(name, ` ${now.long}`);
  };

  // 設定を読む。level は実際に使うレベル（自分で選んでいなければ遠隔設定の初期レベル。時間がきてひらいた傘もここに出る）
  SF.getSettings = async function () {
    const { settings, remoteConfig } = await chrome.storage.local.get(['settings', 'remoteConfig']);
    const config = SF.sanitizeConfig(remoteConfig && remoteConfig.body);
    const s = Object.assign({ sendMetrics: false }, settings);
    return Object.assign(s, { level: SF.effectiveLevel(settings, config), state: SF.umbrellaState(settings, config), stop: SF.stopState(config), ended: SF.ended(config), config });
  };

  // 読んで書くまでのあいだに次の変更が割り込むと、先の変更が消えるので、1 つずつ順に書く
  let saving = Promise.resolve();
  SF.saveSettings = function (patch) {
    saving = saving.catch(() => {}).then(async () => {
      const { settings, remoteConfig } = await chrome.storage.local.get(['settings', 'remoteConfig']);
      const config = SF.sanitizeConfig(remoteConfig && remoteConfig.body);
      await chrome.storage.local.set({ settings: SF.changeSettings(settings, patch, config) });
      return SF.getSettings();
    });
    return saving;
  };
})(globalThis);
