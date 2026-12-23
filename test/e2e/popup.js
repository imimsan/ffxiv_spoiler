// 新しいポップアップ（仕様 2.23）の操作を確かめる（サーバーなしで動く。API はすべて 503）。
//   - 大きな傘がスイッチ。閉じるのは 5 秒数えてから（その間にもう一度押す・「守ったままにする」・Esc で取り消し）。閉じた傘を押すとすぐ前の強さ
//   - 閉じる長さ（1 時間・朝 6 時・アーリーアクセスの日・ずっと）と、クリアした人の画面
//   - 3 つの強さ（ゆるめ=1・ふつう=3・がっちり=5）と矢印キー。2・4 は「細かく」を開いて見せる
//   - アーリーアクセスの日から強くする予約
//   - 続けて 2 回押しても、入れ替わった別のボタンは押されない。押し続けた Enter も 1 回だけ。押したあともフォーカスが残る
//   - その場で語を登録 → 8 秒の間に「取り消す」（取り置き中なので何も送らない）。種類は「ネタバレ語」だけで、切り替えはない
//   - 開いているタブで効いていないときは「守っています」と言わない
const assert = require('node:assert/strict');
const { launch } = require('./harness.js');

(async () => {
  const sent = [];
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64'); // サーバーと同じ形（obfuscate）
  let online = false; // true の間だけ、版番号と配布リストに答える（「今すぐ更新」の確認用）
  const h = await launch({
    api: (r) => {
      const u = r.request().url();
      sent.push(u);
      if (online && u.includes('/v1/version')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ list: 5, config: 0 }) });
      if (online && u.includes('/v1/list')) {
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: 5, spoiler: enc(['ヴァルド']), related: enc([]), authors: enc([]), posts: enc([]), counts: { spoiler: 1, related: 0, authors: 0, posts: 0 } }) });
      }
      return r.fulfill({ status: 503, body: '' });
    },
  });
  const settings = () => h.sw.evaluate(() => chrome.storage.local.get('settings').then((s) => s.settings || {}));
  // 設定を、ポップアップと同じ決まり（SF.changeSettings）で書き換える
  const patch = (o) =>
    h.sw.evaluate(async (o) => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: SF.changeSettings(settings, o, SF.sanitizeConfig()) });
    }, o);
  const DAY = 86400000;
  // アーリーアクセスの日を、きょうから n 日後にする（遠隔設定が届いたことにする）
  const early = (n) =>
    h.sw.evaluate((t) => {
      const day = (add) => new Date(t + add * 86400000).toISOString().slice(0, 10);
      return chrome.storage.local.set({ remoteConfig: { version: 't' + t, body: { earlyAccessDate: day(0), releaseDate: day(4), endDate: day(32) } } });
    }, Date.now() + n * DAY);
  // 保存が終わるまで待ってから確かめる。画面を描くのは保存のあとなので、もう少しだけ待つ
  const settled = async (fn) => {
    for (let i = 0; i < 50 && !fn(await settings()); i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 200));
  };
  // 続けて 2 回押す（2 回目は、1 回目で画面が変わったあとに、同じ場所を押す）
  const twice = async (pop, sel) => {
    const b = await pop.locator(sel).boundingBox();
    await pop.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    for (const clickCount of [1, 2]) {
      await pop.mouse.down({ clickCount });
      await pop.mouse.up({ clickCount });
      await pop.waitForTimeout(150);
    }
  };
  const myWords = () =>
    h.sw.evaluate(async () => SF.decode((await chrome.storage.local.get('myWords')).myWords, []).map((w) => `${w.kind}:${w.raw}`));
  try {
    await h.setLevel(3);
    const pop = await h.ctx.newPage();
    await pop.setViewportSize({ width: 380, height: 600 });
    const url = `chrome-extension://${h.extId}/src/popup/popup.html`;
    const ready = () => pop.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);
    const load = async () => {
      await pop.goto('about:blank');
      await pop.goto(url);
      await ready();
    };
    await load();

    // まだ何もはじいていないうちは、アーリーアクセスまでの日数（同じことを上の 1 行には書かない）。始まったら、見張っている語の数
    await early(12);
    await load();
    assert.equal(await pop.textContent('#big'), '12日');
    assert.equal(await pop.textContent('#big-label'), 'アーリーアクセスまで');
    assert.ok(await pop.isHidden('#days'));
    await early(0);
    await load();
    assert.match(await pop.textContent('#big'), /^[\d,]+語$/);
    assert.equal(await pop.textContent('#big-label'), 'ネタバレ語を見張っています');
    assert.match(await pop.textContent('#days'), /^アーリーアクセス/);
    await early(12);
    // X 以外のタブ（ここではポップアップ自身）では、このタブの数は出さない
    assert.ok(await pop.isHidden('#tabcount-box'));
    // はじいた数が届いたら、それが主役になる
    await h.sw.evaluate(() => addTabMetrics({ judged: 3, actions: { hide: 2 }, ids: ['1', '2'] }));
    await load();
    assert.equal(await pop.textContent('#big'), '2件');
    assert.equal(await pop.textContent('#big-label'), 'これまでにはじいた投稿');
    assert.equal(await pop.textContent('#days'), 'アーリーアクセスまであと 12 日');

    // 大きな傘がスイッチ（2026-12-20 の決定）。押すと 5 秒数えてからオフ。数えている間にもう一度押すと取り消し
    assert.equal(await pop.textContent('#status'), '守っています');
    assert.equal(await pop.$eval('#power', (e) => e.tagName), 'BUTTON');
    assert.equal(await pop.getAttribute('#power', 'role'), 'switch');
    assert.equal(await pop.getAttribute('#power', 'aria-checked'), 'true');
    assert.equal(await pop.getAttribute('.preset[aria-checked="true"]', 'data-level'), '3');
    assert.equal(await pop.$('#cleared'), null, '「ストーリーをクリアした」ボタンはもうない');
    // マウスを乗せると、押せることが分かるように少し浮き上がる
    const before = await pop.$eval('#power', (e) => getComputedStyle(e).transform);
    await pop.hover('#power');
    await pop.waitForTimeout(300);
    assert.notEqual(await pop.$eval('#power', (e) => getComputedStyle(e).transform), before, '乗せると動く');
    // 押す → 数え始める。すぐにはオフにしない。もう一度押すと取り消し
    await pop.click('#power');
    await pop.waitForSelector('#power.counting');
    assert.match(await pop.textContent('#status'), /^傘を閉じるまで [45] 秒$/);
    assert.ok(await pop.isVisible('#power-cancel'));
    await pop.waitForTimeout(1500);
    await settled((s) => s.level === 3);
    assert.equal((await settings()).level, 3, '数えている間は閉じない');
    await pop.click('#power');
    assert.ok(!(await pop.$eval('#power', (e) => e.classList.contains('counting'))), 'もう一度押すと取り消し');
    assert.match(await pop.textContent('#status-sub'), /取り消しました/);
    await pop.waitForTimeout(5000);
    assert.equal((await settings()).level, 3, '取り消したら 5 秒たってもオンのまま');
    // 「守ったままにする」ボタン・Esc でも取り消せる
    await pop.click('#power');
    await pop.click('#power-cancel');
    assert.ok(await pop.isHidden('#power-cancel'));
    await pop.focus('#power');
    await pop.keyboard.press('Enter');
    await pop.waitForSelector('#power.counting');
    await pop.keyboard.press('Escape');
    assert.ok(!(await pop.$eval('#power', (e) => e.classList.contains('counting'))), 'Esc で取り消し');
    // 押して 5 秒待つと閉じる。前の強さを覚えておき、何もしなければ 1 時間でひらく
    const t0 = Date.now();
    await pop.click('#power');
    await pop.waitForSelector('#power.off', { timeout: 8000 });
    assert.ok(Date.now() - t0 >= 4800, `5 秒数えてから閉じる（${Date.now() - t0} ms）`);
    await settled((x) => x.level === 0 && x.offUntil);
    const closed = await settings();
    assert.equal(closed.level, 0);
    assert.equal(closed.lastLevel, 3);
    assert.ok(!closed.clearedAt, '閉じただけでは「クリアした」にしない');
    assert.ok(Math.abs(closed.offUntil - Date.now() - 3600000) < 5000, '何も選ばなければ 1 時間');
    assert.equal(await pop.textContent('#status'), '傘を閉じています');
    assert.match(await pop.textContent('#big'), /^(60|59)分$|^1時間$/);
    assert.match(await pop.textContent('#big-label'), /に、自動でひらきます$/);
    assert.equal(await pop.getAttribute('#power', 'aria-checked'), 'false');
    assert.ok(await pop.isHidden('#strength'), '閉じているときは強さを出さない');
    assert.match(await pop.textContent('#reopen'), /傘をひらく.*「ふつう」で守ります/);

    // いつまで閉じるか。矢印キーでも選べる
    const until = () => pop.$$eval('#until button', (bs) => bs.map((b) => `${b.dataset.value}${b.getAttribute('aria-checked') === 'true' ? '*' : ''}`).join(' '));
    // 保存がすんでから画面を描くので、画面のほうも変わるまで待つ
    const untilIs = async (want, why) => {
      for (let i = 0; i < 50 && (await until()) !== want; i++) await new Promise((r) => setTimeout(r, 100));
      assert.equal(await until(), want, why);
    };
    await untilIs('hour* morning start none');
    await pop.click('#until button[data-value="morning"]');
    await settled((x) => x.offUntil !== closed.offUntil);
    const morning = new Date((await settings()).offUntil);
    assert.equal(await pop.evaluate((t) => new Date(t).getHours(), morning.getTime()), 6);
    assert.ok(morning > Date.now() && morning - Date.now() < 25 * 3600000);
    await untilIs('hour morning* start none');
    await pop.keyboard.press('ArrowRight');
    await settled((x) => x.offUntil === 'start');
    await untilIs('hour morning start* none', '矢印キーで「アーリーアクセスの日まで」');
    assert.ok(await pop.isHidden('#days'), '大きな数字と同じ日数を、上の 1 行で繰り返さない');
    await pop.click('#until button[data-value="none"]');
    await settled((x) => x.offUntil === null);
    await untilIs('hour morning start none*');
    assert.equal(await pop.textContent('#big-label'), '前から、何も隠していません');
    assert.equal((await settings()).lastLevel, 3, '長さを選び直しても、前の強さは変わらない');
    assert.ok(await pop.isHidden('#clear-go'), '始まる前は「クリアした」を出さない');

    // 閉じた傘を押すと、すぐ前の強さで守る
    await pop.click('#power');
    await pop.waitForSelector('#power:not(.off)');
    await settled((x) => x.level === 3);
    assert.equal((await settings()).level, 3, 'すぐ前の強さに戻る');
    assert.ok(!(await pop.$eval('#power', (e) => e.classList.contains('counting'))), 'ひらくときは数えない');
    // 「傘をひらく」のボタンでも同じ
    await patch({ level: 5 });
    await patch({ level: 0, offUntil: null });
    await load();
    await pop.click('#reopen');
    await settled((x) => x.level === 5);
    assert.equal((await settings()).level, 5, '閉じる前が「がっちり」なら「がっちり」に戻る');
    assert.equal(await pop.evaluate(() => document.activeElement.id), 'power', '消えたボタンにフォーカスを残さない');

    // 続けて 2 回押すくせのある人: 1 回目で入れ替わった別のボタンは押されない（「傘をひらく」の下に出た「ふつう」に変わっていた）
    const focused = () => pop.evaluate(() => document.activeElement.id);
    const counting = () => pop.$eval('#power', (e) => e.classList.contains('counting'));
    for (const sel of ['#reopen', '#power']) {
      await patch({ level: 0, offUntil: null });
      await load();
      await twice(pop, sel);
      await settled((x) => x.level > 0);
      assert.equal((await settings()).level, 5, `${sel} を続けて 2 回押しても、閉じる前の強さでひらく`);
      assert.ok(!(await counting()), 'ひらいた傘を、すぐ閉じはじめない');
    }
    // 押し続けた Enter は、1 回だけ数える（ひらく・閉じはじめる・取り消すを繰り返していた）
    await patch({ level: 0, offUntil: null });
    await load();
    await pop.focus('#power');
    for (let i = 0; i < 4; i++) {
      await pop.keyboard.down('Enter');
      await pop.waitForTimeout(i ? 50 : 400); // 本物のキーと同じ間あい
    }
    await pop.keyboard.up('Enter');
    await settled((x) => x.level > 0);
    assert.equal((await settings()).level, 5);
    assert.ok(!(await counting()));
    // 閉じるまで数えているあいだに強さを選んだら、閉じるのはやめる
    await pop.click('#power');
    await pop.waitForSelector('#power.counting');
    await pop.click('.preset[data-level="3"]');
    await settled((x) => x.level === 3);
    assert.ok(!(await counting()), '選んだら、数えるのをやめる');
    await pop.waitForTimeout(5300);
    assert.equal((await settings()).level, 3, '5 秒たっても守ったまま');
    // 「ずっと」を選ぶと予約は終わる。ほかの長さに選び直したら、予約も戻る
    await patch({ startLevel: 5 });
    await patch({ level: 0, offUntil: Date.now() + 3600000 });
    await load();
    await pop.click('#until button[data-value="none"]');
    await settled((x) => !x.startLevel);
    assert.equal((await settings()).offUntil, null);
    await pop.click('#until button[data-value="hour"]');
    await settled((x) => x.startLevel);
    assert.equal((await settings()).startLevel, 5, '選び直しただけで、予約が消えない');
    await patch({ level: 5, startLevel: null });
    await load();

    // 3 つの強さと矢印キー
    await pop.click('.preset[data-level="5"]');
    await pop.waitForSelector('.preset[data-level="5"][aria-checked="true"]');
    assert.equal((await settings()).level, 5);
    await pop.focus('.preset[data-level="5"]');
    await pop.keyboard.press('ArrowLeft');
    await pop.waitForSelector('.preset[data-level="3"][aria-checked="true"]');
    assert.equal(await pop.evaluate(() => document.activeElement.dataset.level), '3', 'フォーカスも動く');
    assert.equal(await pop.$$eval('#presets [tabindex="0"]', (a) => a.length), 1, 'Tab で止まるのは 1 つだけ');
    // 2 は 3 つの中にないので「細かく」を開く
    await h.setLevel(2);
    await pop.reload();
    await pop.waitForFunction(() => performance.getEntriesByName('sf-ready').length > 0);
    assert.equal(await pop.$$eval('#presets [aria-checked="true"]', (a) => a.length), 0);
    assert.ok(await pop.evaluate(() => document.getElementById('fine').open), '2 のときは「細かく」を開いて見せる');
    assert.equal(await pop.getAttribute('#levels [aria-checked="true"]', 'data-level'), '2');
    // 隠すものの一覧は、強さに合わせて点く
    const lit = () => pop.$$eval('#cover li', (a) => a.filter((e) => e.classList.contains('on')).length);
    assert.equal(await lit(), 3);
    await pop.click('#levels [data-level="5"]');
    await pop.waitForSelector('#levels [data-level="5"][aria-checked="true"]');
    assert.equal(await lit(), 6);
    await pop.click('#levels [data-level="1"]');
    await pop.waitForSelector('#levels [data-level="1"][aria-checked="true"]');
    assert.equal(await lit(), 2);

    // ゆるめている人には、アーリーアクセスの日から「ふつう」に上げる予約をすすめる（自動では上げない）
    await early(40);
    await load();
    assert.match(await pop.textContent('#offer-box'), /「ふつう」に上げますか/);
    await twice(pop, '#offer-ok');
    await settled((x) => x.startLevel === 3);
    assert.equal((await settings()).startLevel, 3, '続けて 2 回押しても、予約は残る');
    assert.equal((await settings()).level, 1, '予約だけして、いまの強さは変えない');
    assert.ok(await pop.isHidden('#offer-box'));
    assert.match(await pop.textContent('#booked-text'), /から「ふつう」に上げます$/);
    // 押したボタンは消えるので、フォーカスは代わりのボタンへ移す（何を予約したかも、いっしょに読まれる）
    assert.equal(await focused(), 'booked-no');
    assert.equal(await pop.getAttribute('#booked-no', 'aria-describedby'), 'booked-text');
    await pop.click('#booked-no');
    await settled((x) => !x.startLevel);
    assert.ok(await pop.isVisible('#offer-box'), '取り消すと、また予約できる');
    assert.equal(await focused(), 'offer-ok');
    await pop.click('#offer-no');
    await settled((x) => x.startAsked === 3);
    assert.equal(await focused(), 'power');
    await load();
    assert.ok(await pop.isHidden('#offer-box'), '断ったら、もうすすめない');
    // ふつうの人には、2 週間前から「がっちり」をすすめる
    await h.setLevel(3);
    await load();
    assert.ok(await pop.isHidden('#offer-box'));
    await early(10);
    await load();
    assert.match(await pop.textContent('#offer-box'), /「がっちり」に上げますか/);

    // その場で登録 → 取り消す（種類の切り替えはない。2026-12-20）
    await pop.click('#add-box summary');
    await pop.fill('#add-word', 'ab');
    await pop.click('#add-go');
    await pop.waitForSelector('#toast:not(.hidden)');
    assert.match(await pop.textContent('#toast-text'), /3 文字以上/);
    await pop.fill('#add-word', 'テストノゴ');
    await pop.press('#add-word', 'Enter');
    await pop.waitForFunction(() => /ネタバレ語に登録しました/.test(document.getElementById('toast-text').textContent));
    assert.deepEqual(await myWords(), ['spoiler:テストノゴ']);
    assert.equal(await pop.inputValue('#add-word'), '', '登録したら欄を空にする');
    assert.deepEqual(await pop.$$eval('#toast-actions button', (bs) => bs.map((b) => b.textContent)), ['取り消す'], '種類を切り替えるボタンは出さない');
    // 続けて次の語を打てるように、答えは欄にもボタンにも重ならない（125%・150% の拡大では、480・400px までしか見えない）
    const size = pop.viewportSize();
    for (const height of [600, 480, 400]) {
      await pop.setViewportSize({ width: 380, height });
      const covered = await pop.evaluate(() => {
        document.getElementById('add-word').scrollIntoView({ block: 'nearest' });
        return ['add-word', 'add-go'].filter((id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          return !document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest(`#${id}`);
        });
      });
      assert.deepEqual(covered, [], `高さ ${height}px`);
    }
    await pop.setViewportSize(size);
    await pop.focus('#toast-actions button');
    await pop.keyboard.press('Enter');
    await pop.waitForFunction(() => /取り消しました/.test(document.getElementById('toast-text').textContent));
    assert.equal(await focused(), 'add-word', '「取り消す」を押したあとも、登録の欄にいる');
    assert.deepEqual(await myWords(), []);
    await pop.waitForTimeout(500);
    assert.equal(sent.filter((u) => u.includes('/v1/report')).length, 0, '8 秒以内に取り消した語は送らない');

    // 「みんなの登録」の 3 つの数（FF14の話題の語の数は出さない）は、カーソルを乗せても、キーボードで選んでも説明が出る。Esc で閉じる
    await pop.click('#stats-box summary');
    const tipShown = (id) => pop.$eval(`#${id}`, (e) => getComputedStyle(e).display !== 'none');
    for (const [label, id, re] of [
      ['ネタバレ語', 'tip-spoiler', /ネタバレそのもの/],
      ['FF14 勢', 'tip-authors', /「ふつう＋」からは/],
      ['自分の登録', 'tip-mine', /あなたがこのパソコンで/],
    ]) {
      const tile = `.stat[aria-describedby="${id}"]`;
      assert.equal(await tipShown(id), false, `${label}: 最初は説明を出さない`);
      assert.match(await pop.textContent(`#${id}`), re);
      assert.match(await pop.$eval(tile, (e) => e.textContent), new RegExp(label));
      await pop.hover(tile);
      assert.equal(await tipShown(id), true, `${label}: カーソルで説明が出る`);
      // 吹き出しがポップアップの幅（380px）からはみ出さない
      const box = await pop.$eval(`#${id}`, (e) => e.getBoundingClientRect().toJSON());
      assert.ok(box.left >= 0 && box.right <= 380, `${label}: はみ出し ${JSON.stringify(box)}`);
      await pop.mouse.move(0, 0);
      assert.equal(await tipShown(id), false);
    }
    await pop.focus('#stats-box summary');
    await pop.keyboard.press('Tab');
    assert.equal(await pop.evaluate(() => document.activeElement.getAttribute('aria-describedby')), 'tip-spoiler');
    assert.equal(await tipShown('tip-spoiler'), true, 'キーボードで選んでも説明が出る');
    assert.equal(await pop.$$eval('.stat', (s) => s.length), 3, 'FF14の話題の語の数は出さない');
    await pop.keyboard.press('Tab');
    assert.equal(await tipShown('tip-spoiler'), false);
    assert.equal(await tipShown('tip-authors'), true);
    await pop.keyboard.press('Escape');
    assert.equal(await tipShown('tip-authors'), false, 'Esc で閉じる');
    await pop.keyboard.press('Shift+Tab');
    await pop.keyboard.press('Tab');
    assert.equal(await tipShown('tip-authors'), true, '選び直すとまた出る');

    // 「今すぐ更新」は押したら結果を出す（つながらない・受け取った・変わりなし）。フォーカスはボタンに残る
    await pop.focus('#sync');
    await pop.keyboard.press('Enter');
    await pop.waitForSelector('#sync-msg:not(.hidden)');
    assert.match(await pop.textContent('#sync-msg'), /つながりませんでした/);
    assert.equal(await focused(), 'sync');
    online = true;
    await pop.click('#sync');
    await pop.waitForFunction(() => /新しい登録を受け取りました/.test(document.getElementById('sync-msg').textContent));
    await pop.click('#sync');
    await pop.waitForFunction(() => /新しい登録はありません/.test(document.getElementById('sync-msg').textContent));
    assert.equal(await pop.getAttribute('#sync-msg', 'role'), 'status', '読み上げにも伝わる');
    online = false;

    // 閉じているだけの間は、登録の欄は閉じたまま。発売のあとは「クリアした」を選べる
    await early(-6);
    await patch({ level: 0, offUntil: null });
    await load();
    assert.equal(await pop.evaluate(() => document.getElementById('add-box').open), false);
    assert.ok(await pop.isVisible('#clear-go'));
    await pop.click('#clear-go');
    await settled((x) => x.clearedAt);
    assert.equal(await pop.textContent('#status'), 'クリアおめでとう！');
    assert.equal(await pop.textContent('#big-label'), 'ここまでにはじいた投稿');
    assert.ok(await pop.evaluate(() => document.getElementById('add-box').open), 'クリアした人には、登録の欄を開いておく');
    assert.match(await pop.textContent('#add-title'), /次の人の傘になる/);
    assert.ok(await pop.isHidden('#off-box'));

    // 開いているタブで効いていないとき。X なのに返事がない（拡張機能が新しくなる前から開いている）→ 読み込み直すボタン
    await h.setLevel(3);
    const alertOf = async (stub) => {
      const p = await h.ctx.newPage();
      await p.addInitScript(stub);
      await p.goto(url);
      await p.waitForFunction(() => performance.getEntriesByName('sf-tab').length > 0);
      const r = { status: await p.textContent('#status'), go: (await p.isVisible('#tab-alert-go')) && (await p.textContent('#tab-alert-go')) };
      await p.close();
      return r;
    };
    assert.deepEqual(await alertOf(() => { chrome.tabs.query = async () => [{ id: 987654, url: 'https://x.com/home', status: 'complete' }]; }),
      { status: '守れていません', go: 'X を読み込み直して守る' });
    assert.deepEqual(await alertOf(() => { chrome.permissions.contains = async () => false; }),
      { status: '守れていません', go: 'X を見ることを許可する' });
    assert.deepEqual(await alertOf(() => { chrome.tabs.query = async () => [{ id: 987654, url: 'https://x.com/home', status: 'loading' }]; }),
      { status: '守っています', go: false }, '読み込み中は騒がない');
    console.log('OK: ポップアップ（傘の開け閉め・閉じる長さ・3 つの強さ・予約・その場で登録と取り消し・3 つの数の説明・今すぐ更新の結果・クリアした人・効いていないタブ）');
  } finally {
    await h.ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
