(async function () {
  const SF = globalThis.SF;
  const $ = (id) => document.getElementById(id);
  $('title').textContent = SF.CONFIG.APP_NAME;
  document.title = `ようこそ | ${SF.CONFIG.APP_NAME}`;
  $('privacy').href = new URL('privacy.html', SF.CONFIG.SITE_URL).toString();

  async function draw(level) {
    SF.renderLevelPicker($('levels'), level, async (v) => {
      await SF.saveSettings({ level: v });
      $('saved').textContent = `${SF.LEVELS.find((l) => l.value === v).label} にしました`;
      draw(v);
    }, { recommend: true });
  }
  draw((await SF.getSettings()).level);
})();
