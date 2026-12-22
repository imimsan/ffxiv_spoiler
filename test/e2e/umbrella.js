// 傘の開け閉めを本物の Chromium で確かめる: ツールバーの印・時間がきたら自分でひらく・開いたままの X に効く
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error('待っても変わらない: ' + what);
    await sleep(100);
  }
};

(async () => {
  const h = await launch();
  try {
    const warnings = [];
    h.sw.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
    const title = () => h.sw.evaluate(() => chrome.action.getTitle({}));
    const save = (patch) =>
      h.sw.evaluate(async (p) => {
        const { settings } = await chrome.storage.local.get('settings');
        await chrome.storage.local.set({ settings: SF.changeSettings(settings, p, SF.sanitizeConfig()), introSeen: 1 });
      }, patch);

    await save({ level: 3 });
    await until(async () => /守っています・ふつう/.test(await title()), 3000, 'オンの印');

    h.setFixture({
      tweets: [
        { id: '1', handle: 'user_a', name: 'A', text: '新ジョブ楽しい #FF14' },
        { id: '2', handle: 'user_b', name: 'B', text: '今日のお昼はオムライス' },
      ],
    });
    const x = await h.ctx.newPage();
    await x.goto('https://x.com/home');
    const actions = () => x.$$eval('article', (as) => as.map((a) => a.dataset.sfAction));
    await until(async () => (await actions()).join() === 'hide,show', 5000, '守っているあいだは隠れる');

    // 3 秒だけ閉じる → 印が閉じた傘になり、X の投稿も出る
    await save({ level: 0, offUntil: Date.now() + 3000 });
    await until(async () => /傘を閉じています・.*にひらきます/.test(await title()), 2000, 'オフの印');
    await until(async () => (await actions()).join() === 'show,show', 2000, '閉じたら出る');

    // 時間がきたら、どちらも自分で戻る（再読み込みもポップアップの操作もしない）
    await until(async () => (await actions()).join() === 'hide,show', 6000, '時間がきたら隠れる');
    assert.match(await x.textContent('.sf-toast'), /時間になったので、傘をひらきました（ふつう）/);
    await until(async () => /守っています・ふつう/.test(await title()), 5000, '時間がきたら印も戻る');

    assert.deepEqual(warnings.filter((w) => /icon failed/.test(w)), [], '印の画像を読めている');
    console.log('OK: 傘の開け閉め（ツールバーの印・時間がきたら自分でひらく）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
