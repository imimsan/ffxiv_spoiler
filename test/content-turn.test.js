// 時間がきたら、開いたままの X の画面が自分で守り始めるか（再読み込み・ポップアップの操作なしで）
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll } = require('./content-harness.js');

test.after(closeAll);

const posts = [
  { id: '1', handle: 'user_a', name: 'A', text: '新ジョブ楽しい #FF14' },
  { id: '2', handle: 'user_b', name: 'B', text: '今日のお昼はオムライス' },
];
const state = (h) => [...h.w.document.querySelectorAll('article')].map((a) => a.dataset.sfAction || '(まだ)');
const toast = (h) => (h.w.document.querySelector('.sf-toast') || {}).textContent || '';
const hide = (h, hidden) => {
  Object.defineProperty(h.w.document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(h.w.document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  h.w.document.dispatchEvent(new h.w.Event('visibilitychange'));
};
// 画面を作るのに時間がかかる混んだ機械でも結果が変わらないよう、余裕を持って閉じ、時間がくるのを待つ
const CLOSED_MS = 2500;
const closed = () => ({ level: 0, levelChosen: true, lastLevel: 3, offAt: Date.now(), offUntil: Date.now() + CLOSED_MS });
const until = async (ok, what) => {
  for (let i = 0; i < 400; i++) {
    if (ok()) return;
    await sleep(25);
  }
  assert.fail(`待っても変わらない: ${what}`);
};
const pass = (settings) => sleep(Math.max(0, settings.offUntil - Date.now()) + 400);

test('時間を決めて閉じた傘は、開いたままの画面でも、時間がくるとひらく', async () => {
  const settings = closed();
  const h = await open({ posts, settings });
  await until(() => !state(h).includes('(まだ)'), '判定がすむ');
  if (Date.now() < settings.offUntil) assert.deepEqual(state(h), ['show', 'show'], '閉じているあいだは隠さない');
  await until(() => state(h)[0] === 'hide', 'ひらいて隠す');
  assert.deepEqual(state(h), ['hide', 'show']);
  await until(() => toast(h), '知らせ');
  assert.match(toast(h), /時間になったので、傘をひらきました（ふつう）/);
  assert.equal(h.counts.storageWrites, 0, '画面からは設定を書き換えない');
});

test('隠れているタブでもひらき、知らせるのは画面に戻ってから', async () => {
  const settings = closed();
  const h = await open({ posts, settings });
  hide(h, true);
  await pass(settings);
  assert.equal(toast(h), '');
  hide(h, false);
  await until(() => toast(h), '知らせ');
  assert.deepEqual(state(h), ['hide', 'show']);
  assert.match(toast(h), /傘をひらきました/);
});

test('保存を読めなくなったタブ（拡張機能の更新のあとなど）でも、時間がくればひらく', async () => {
  let gone = false;
  const h = await open({
    posts,
    settings: closed(),
    get: async (keys, real) => {
      if (gone) throw new Error('Extension context invalidated.');
      return real(keys);
    },
  });
  await until(() => !state(h).includes('(まだ)'), '判定がすむ');
  gone = true;
  await until(() => state(h)[0] === 'hide', 'ひらいて隠す');
  assert.deepEqual(state(h), ['hide', 'show']);
});

// ---- アーリーアクセスが始まったのに、守りが弱いままの人へ（勝手には変えず、聞く） ----
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();
const started = (days = 1) => ({ version: 't', body: { earlyAccessDate: iso(Date.now() - days * DAY), releaseDate: iso(Date.now() + 3 * DAY), endDate: iso(Date.now() + 30 * DAY) } });
const press = (h, label) => [...h.w.document.querySelectorAll('.sf-toast button')].find((b) => b.textContent === label).click();
const openStarted = (settings, saved) => open({ posts, settings, saved: { remoteConfig: started(), introSeen: 1, ...saved } });

test('始まってからも「ゆるめ」のままの人には、上げるかどうかを聞く。押したときだけ変える', async () => {
  const h = await openStarted({ level: 1, levelChosen: true });
  await until(() => toast(h), '問い');
  assert.match(toast(h), /アーリーアクセスの期間に入りました。いまの強さは「ゆるめ」です/);
  assert.equal(h.data.settings.level, 1, '聞いただけでは変えない');
  press(h, '「ふつう」に上げる');
  await until(() => h.data.settings.level === 3, '強さが変わる');
});

test('「ずっと」閉じたままの人にも聞く。「このまま」と答えたら、もう聞かない', async () => {
  const off = { level: 0, levelChosen: true, lastLevel: 4, offAt: Date.now() - 9 * DAY };
  const h = await openStarted(off);
  await until(() => toast(h), '問い');
  assert.match(toast(h), /傘は閉じたままで、何も隠していません/);
  press(h, 'このまま');
  await until(() => h.data.startAskedAt === 'done', '答えを控える');
  assert.equal(h.data.settings.level, 0);
  const again = await openStarted(off, { startAskedAt: 'done' });
  await sleep(2500);
  assert.equal(toast(again), '');
});

test('ふつう以上の人・時間でひらく人・始まってから自分で閉じた人・今日もう聞いた人には、聞かない', async () => {
  const off = { level: 0, levelChosen: true, lastLevel: 3 };
  const quiet = await Promise.all([
    openStarted({ level: 3, levelChosen: true }),
    openStarted({ ...off, offAt: Date.now(), offUntil: Date.now() + DAY }),
    openStarted({ ...off, offAt: Date.now() - 3600000 }),
    openStarted({ level: 1, levelChosen: true }, { startAskedAt: Date.now() - 3600000 }),
  ]);
  await sleep(2500);
  for (const [i, h] of quiet.entries()) assert.equal(toast(h), '', String(i));
});
