// 設定とようこその画面を、本物の Chromium で確かめる（サーバーなしで動く。API はすべて 503）。
//   - ようこそ: 強さを選ぶと、見本のタイムラインで隠れる数が変わる。そのまま「次へ」を押しても、見えている強さを選んだことになる
//   - 設定: 閉じている・クリアしたときの案内、アーリーアクセスの日の予約、ほかの画面で変えたことがすぐ映る、
//     欄を指定して開いたときの位置、戻せない操作は 2 回聞く
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

(async () => {
  const h = await launch();
  const ext = (f) => `chrome-extension://${h.extId}/src/${f}`;
  const settings = () => h.sw.evaluate(() => chrome.storage.local.get('settings').then((s) => s.settings || {}));
  const patch = (o) =>
    h.sw.evaluate(async (o) => {
      const { settings, remoteConfig } = await chrome.storage.local.get(['settings', 'remoteConfig']);
      await chrome.storage.local.set({ settings: SF.changeSettings(settings, o, SF.sanitizeConfig(remoteConfig && remoteConfig.body)) });
    }, o);
  const until = async (fn, what) => {
    for (let i = 0; i < 60; i++) {
      if (await fn()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('待っても変わらない: ' + what);
  };
  const errors = [];
  const open = async (url, w, ht) => {
    const p = await h.ctx.newPage();
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('dialog', (d) => {
      errors.push('ブラウザーの確認の窓が出た: ' + d.message());
      d.dismiss();
    });
    await p.setViewportSize({ width: w, height: ht });
    await p.goto(url);
    return p;
  };
  try {
    // ---- ようこそ ----
    const wel = await open(ext('welcome/welcome.html'), 1280, 800);
    await wel.waitForSelector('#try li');
    const count = () => wel.textContent('#try-count');
    assert.equal(await wel.getAttribute('#choices [aria-checked="true"]', 'data-level'), '3', 'はじめは「ふつう」');
    assert.match(await count(), /4 件のうち3件をはじきます/);
    await wel.click('#choices [data-level="1"]');
    await until(async () => /うち1件/.test(await count()), 'ゆるめの見本');
    await wel.keyboard.press('ArrowLeft'); // 端から回って「がっちり」へ
    await until(async () => /うち4件/.test(await count()), 'がっちりの見本');
    assert.equal(await wel.evaluate(() => document.activeElement.dataset.level), '5', 'フォーカスも動く');
    assert.equal((await settings()).level, 5);
    // 何も選ばずに進んでも、見えている強さを選んだことにする
    await h.sw.evaluate(() => chrome.storage.local.set({ settings: {} }));
    await wel.reload();
    await wel.waitForSelector('#try li');
    await wel.click('#next');
    await until(async () => (await settings()).levelChosen, '選んだことになる');
    assert.equal((await settings()).level, 3);
    await wel.close();

    // ---- 設定: 強さと予約 ----
    const opt = await open(ext('options/options.html'), 1280, 900);
    const ready = () => opt.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);
    await ready();
    assert.ok(await opt.isHidden('#closed'));
    assert.equal(await opt.$('#levels [data-level="0"]'), null, '閉じるのは、長さを選べる傘のアイコンだけ');
    assert.match(await opt.textContent('#book-text'), /のアーリーアクセスから「がっちり」に上げる$/);
    await opt.check('#book-on');
    await until(async () => (await settings()).startLevel === 5, '予約');
    assert.equal((await settings()).level, 3, 'いまの強さは変えない');
    await opt.uncheck('#book-on');
    await until(async () => !(await settings()).startLevel, '予約の取り消し');
    await opt.click('#presets [data-level="5"]');
    await until(() => opt.isHidden('#book'), 'もう一番強いなら、予約は出さない');

    // ほかの画面で傘を閉じると、開いたままの設定にもすぐ映る。ここからもひらける（閉じる前の強さで）
    await patch({ level: 0, offUntil: Date.now() + 3600000 });
    await until(() => opt.isVisible('#closed'), '閉じた案内');
    assert.match(await opt.textContent('#closed-text'), /^いまは傘を閉じています。.*に、自動でひらきます。$/);
    await opt.click('#reopen');
    await until(async () => (await settings()).level === 5, '前の強さでひらく');
    await until(() => opt.isHidden('#closed'), '案内が消える');
    await h.sw.evaluate(() => chrome.storage.local.set({ remoteConfig: { version: 'x', body: { disabled: true, disabledMessage: '点検中です。' } } }));
    await until(() => opt.isVisible('#closed'), '停止中の案内');
    assert.match(await opt.textContent('#closed-text'), /点検中|停止|止めて/);
    assert.ok(await opt.isHidden('#reopen'), '停止中は、ひらくボタンを出さない');
    await h.sw.evaluate(() => chrome.storage.local.remove('remoteConfig'));

    // ---- 欄を指定して開いたとき（クリアした人が、ポップアップの「まとめて読む」を押す）: 一覧が長くても、その欄が上に来る ----
    await h.sw.evaluate(async () => {
      const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
      await chrome.storage.local.set({
        remoteConfig: { version: 't', body: { earlyAccessDate: day(-10), releaseDate: day(-6), endDate: day(22) } },
        settings: { level: 0, levelChosen: true, lastLevel: 3, clearedAt: Date.now() },
      });
      for (let i = 0; i < 8; i++) await addWord(`ヴァルド${'アイウエオカキク'[i]}`, 'spoiler');
      for (let i = 0; i < 6; i++) await setAuthor(`author_${i}`, true);
      await chrome.storage.local.set({ readLater: Array.from({ length: 40 }, (_, i) => ({ id: String(100 + i), h: `writer_${i}`, r: 'care', t: Date.now() })) });
    });
    await opt.goto('about:blank');
    await opt.goto(ext('options/options.html#sec-later'));
    await ready();
    assert.match(await opt.textContent('#closed-text'), /クリアおめでとう/);
    assert.equal(await opt.$$eval('#later a', (a) => a.length), 40);
    const top = await opt.$eval('#sec-later', (e) => e.getBoundingClientRect().top);
    assert.ok(top >= 0 && top < 120, `「クリアしたら読む」が上に来る（${Math.round(top)}px）`);

    // ---- 戻せない操作は、同じ場所でもう一度聞く。続けて 2 回押しただけでは消えない ----
    await opt.click('#later-clear');
    assert.equal(await opt.textContent('#later-clear'), '本当にすべて消す');
    await opt.click('#later-clear + *, button:has-text("やめる")');
    assert.equal(await opt.textContent('#later-clear'), 'すべて消す');
    await opt.dblclick('#later-clear');
    assert.equal(await h.sw.evaluate(async () => (await chrome.storage.local.get('readLater')).readLater.length), 40, '続けて 2 回押しただけでは消えない');
    await opt.reload();
    await ready();
    await opt.click('#later-clear');
    await opt.waitForTimeout(700);
    await opt.click('#later-clear');
    await until(() => h.sw.evaluate(async () => !((await chrome.storage.local.get('readLater')).readLater || []).length), '2 回目で消える');
    await opt.close();

    assert.deepEqual(errors, []);
    console.log('OK: 設定とようこそ（見本のタイムライン・予約・閉じた傘の案内・欄を指定して開く・消す前にもう一度聞く）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
