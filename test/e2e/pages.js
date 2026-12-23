// 設定とようこその画面を、本物の Chromium で確かめる（サーバーなしで動く。API はすべて 503）。
//   - ようこそ: 強さを選ぶと、見本のタイムラインで隠れる数が変わる。そのまま「次へ」を押しても、見えている強さを選んだことになる
//   - 設定: 閉じている・クリアしたときの案内、アーリーアクセスの日の予約、ほかの画面で変えたこと・時間がきたことがすぐ映る、
//     欄を指定して開いたときの位置、一覧から消したあとのフォーカス、戻せない操作は 2 回聞く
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
    await patch({ level: 3 });
    await patch({ level: 0, offUntil: Date.now() + 3600000 });
    await until(() => opt.isVisible('#closed'), '閉じた案内');
    assert.match(await opt.textContent('#closed-text'), /^いまは傘を閉じています。.*に、自動でひらきます。$/);
    // 続けて 2 回押しても、2 回目が、案内が消えて上がってきた「がっちり」に当たらない
    const b = await opt.locator('#reopen').boundingBox();
    await opt.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    for (const clickCount of [1, 2]) {
      await opt.mouse.down({ clickCount });
      await opt.mouse.up({ clickCount });
      await opt.waitForTimeout(200);
    }
    assert.equal((await settings()).level, 3, '前の強さでひらく');
    await until(() => opt.isHidden('#closed'), '案内が消える');
    // 開いたままでも、ひらく時間がきたら案内が消える
    await patch({ level: 0, offUntil: Date.now() + 1500 });
    await until(() => opt.isVisible('#closed'), '閉じた案内');
    await until(() => opt.isHidden('#closed'), '時間がきたら、案内が消える');
    // 便利機能のスイッチも、ほかの画面で変えたとおりになる
    const later = '[data-feature="readLater"]';
    assert.equal(await opt.isChecked(later), true);
    await patch({ features: { readLater: false } });
    await until(async () => !(await opt.isChecked(later)), 'スイッチが切り替わる');
    await until(async () => /いまは控えていません/.test(await opt.textContent('#later-note')), '控えていないことを、欄にも書く');
    await patch({ features: { readLater: true } });
    // みんなのリストが届いたら、そこにいる人にだけ「報告」のボタンが出る
    await h.sw.evaluate(() => chrome.storage.local.set({ trustedAuthors: { tomo_ff: { t: Date.now() } } }));
    const buttons = () => opt.$$eval('#trusted li button', (a) => a.map((b) => b.textContent).join('・'));
    await until(async () => (await buttons()) === '隠すように戻す', '隠さない人');
    await h.sw.evaluate(() => chrome.storage.local.set({ shared: { version: 3, spoiler: SF.encode([]), related: SF.encode([]), authors: SF.encode(['tomo_ff']), posts: SF.encode([]), counts: {}, fetchedAt: Date.now() } }));
    await until(async () => (await buttons()) === 'FF14 をしていない人だと報告・隠すように戻す', '報告のボタンが出る');
    // 語の登録: 答えを待っているあいだに打った次の語は消さない。知らせが出たときには、一覧にも入っている
    await opt.evaluate(() => {
      const real = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (m) => {
        const r = await real(m);
        if (m.type === 'addWord') await new Promise((done) => setTimeout(done, 500));
        return r;
      };
    });
    await opt.fill('#word-input', 'ヴァルドの塔');
    await opt.press('#word-input', 'Enter');
    await opt.fill('#word-input', 'ミルシェの城');
    await until(async () => /ヴァルドの塔/.test(await opt.textContent('#word-msg')), '登録の知らせ');
    assert.equal(await opt.inputValue('#word-input'), 'ミルシェの城');
    assert.equal(await opt.$$eval('#words li button', (a) => a.filter((b) => b.textContent === '取り消す').length), 1);
    await opt.press('#word-input', 'Enter');
    await until(async () => (await opt.inputValue('#word-input')) === '', '送った語は、欄から消える');
    // 「みんなにも登録する」は、押すと文といっしょに消える。キーボードの場所は、語を書く欄に戻す
    await opt.fill('#word-input', 'おめでとう');
    await opt.press('#word-input', 'Enter');
    await opt.focus('#word-msg button');
    await opt.keyboard.press('Enter');
    await until(async () => (await opt.locator('#word-msg button').count()) === 0, 'みんなにも登録した知らせ');
    assert.equal(await opt.evaluate(() => document.activeElement.id), 'word-input');
    await h.sw.evaluate(() => removeMyWord('おめでとう', 'spoiler'));
    await until(async () => (await opt.$$eval('#words .badge', (a) => a.length)) === 2, '取り消した語が消える');
    // 今日の分を超えて明日に回したかどうかは、語を保存したあとで決まる。ほかの画面で登録したときも、一覧に映る
    const states = () => opt.$$eval('#words .badge', (a) => a.map((b) => b.textContent).join('・'));
    assert.equal(await states(), '確認待ち・確認待ち');
    await h.sw.evaluate(async () => {
      const { pending } = await chrome.storage.local.get('pending');
      await chrome.storage.local.set({ pending: SF.encode(SF.decode(pending, []).map((p) => Object.assign(p, { dueAt: Date.now() + 86400000 }))) });
    });
    await until(async () => (await states()) === '明日から送ります・明日から送ります', '明日に回したこと');
    // 目のボタンで出した語は、ほかの登録を送っているあいだも、出たままにする（自分で伏せるまで）
    const seen = () => opt.$$eval('#words li', (a) => a.filter((x) => x.querySelector('.eye[aria-pressed="true"]') && !x.querySelector('.mask')).length);
    await opt.click('#words li .eye');
    assert.equal(await seen(), 1);
    await h.sw.evaluate(() => setAuthor('eye_test', true));
    await until(() => opt.$$eval('#authors li', (a) => a.some((x) => x.textContent.includes('eye_test'))), '登録した人');
    await opt.waitForTimeout(500);
    assert.equal(await seen(), 1);
    // 「間違い」と報告した自分の語は、「外した語を元に戻す」では戻らない。押す前に、そう書いておく
    assert.ok(await opt.isHidden('#ignored-note'));
    await h.sw.evaluate(() => reportWrong(['ミルシェの城']));
    await until(() => opt.isVisible('#ignored-note'), '戻らないものの説明');
    await opt.click('#clear-ignored');
    await until(() => opt.isHidden('#ignored-note'), '説明が消える');
    // 語の配布が終わったら、「みんなに送る」「確認待ち」の説明も、報告のボタンも出さない
    const promises = () => opt.$$eval('[data-until-end]', (a) => a.filter((e) => e.checkVisibility()).length);
    assert.ok(await promises());
    await h.sw.evaluate(() => chrome.storage.local.set({ remoteConfig: { version: 'x', body: { earlyAccessDate: '2020-01-01', releaseDate: '2020-01-05', endDate: new Date(Date.now() - 86400000).toISOString() } } }));
    await until(async () => (await promises()) === 0, '終わったあとの説明');
    await until(async () => (await buttons()) === '隠すように戻す', '終わったあとの報告のボタン');
    await h.sw.evaluate(() => chrome.storage.local.remove(['remoteConfig', 'myWords', 'ignoredWords', 'trustedAuthors', 'shared']));
    // メニューで選んだ欄に印が付く（画面の上まで送れない、終わりのほうの欄でも）
    const marked = () => opt.textContent('.toc [aria-current]');
    for (const name of ['クリアしたら読む', 'データ']) {
      await opt.click(`.toc a:has-text("${name}")`);
      await opt.waitForTimeout(900);
      assert.equal(await marked(), name);
    }
    await opt.mouse.wheel(0, -5000);
    await until(async () => (await marked()) === '守りの強さ', '自分で動かしたら、見えている欄に付く');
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
    assert.equal(await marked(), 'クリアしたら読む');

    // ---- 一覧から消したあとも、フォーカスは同じ場所に来た行の、同じボタンに残る。なくなったら見出しへ ----
    const at = () => opt.evaluate(() => {
      const a = document.activeElement;
      const row = a.closest('li');
      return `${a.textContent.trim()}${row ? '・' + [...row.parentElement.children].indexOf(row) + '行目' : ''}`;
    });
    for (const [ul, button] of [['#words', '取り消す'], ['#authors', '登録を取り消す'], ['#later', '消す']]) {
      const rows = () => opt.$$eval(`${ul} li`, (a) => a.length);
      const n = await rows();
      await opt.focus(`${ul} li:nth-child(2) button:last-of-type`);
      assert.equal(await at(), `${button}・1行目`);
      await opt.keyboard.press('Enter');
      await until(async () => (await rows()) === n - 1, `${ul} の行が消える`);
      assert.equal(await at(), `${button}・1行目`, `${ul}: 消したあとも同じ場所`);
    }
    await h.sw.evaluate(() => chrome.storage.local.get('readLater').then(({ readLater }) => chrome.storage.local.set({ readLater: readLater.slice(0, 1) })));
    await until(async () => (await opt.$$eval('#later li', (a) => a.length)) === 1, '1 件になる');
    await opt.focus('#later li button');
    await opt.keyboard.press('Enter');
    await until(async () => (await at()).startsWith('クリアしたら読む'), '最後の 1 件を消したら、見出しへ');
    await h.sw.evaluate(() => chrome.storage.local.set({ readLater: Array.from({ length: 40 }, (_, i) => ({ id: String(100 + i), h: `writer_${i}`, r: 'care', t: Date.now() })) }));
    await until(async () => (await opt.$$eval('#later a', (a) => a.length)) === 40, '一覧が戻る');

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
