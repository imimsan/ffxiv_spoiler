const test = require('node:test');
const assert = require('node:assert/strict');
const SF = require('./load-shared.js');

test('遠隔設定: 型と範囲が外れた値は同梱の初期値を使い、知らない項目は捨てる', () => {
  const c = SF.sanitizeConfig({
    checkSeconds: 5,
    idleSyncMinutes: 30,
    defaultLevel: 9,
    autoAuthorAction: 'hide',
    worlds: ['tiamat', 'Bad World'],
    selectors: { article: 'article[data-testid="post"]', text: 123 },
    endDate: 'いつか',
    disabled: 'yes',
    evil: 'alert(1)',
  });
  assert.equal(c.checkSeconds, 60);
  assert.equal(c.idleSyncMinutes, 30);
  assert.equal(c.defaultLevel, 3);
  assert.equal(c.autoAuthorAction, 'blurMedia');
  assert.deepEqual(c.worlds, SF.DEFAULT_CONFIG.worlds);
  assert.equal(c.selectors.article, 'article[data-testid="post"]');
  assert.equal(c.selectors.text, SF.DEFAULT_CONFIG.selectors.text);
  assert.equal(c.endDate, SF.DEFAULT_CONFIG.endDate);
  assert.equal(c.disabled, false);
  assert.equal('evil' in c, false);
  assert.deepEqual(SF.sanitizeConfig(null), SF.sanitizeConfig({}));
});

test('レベル: 自分で選ぶまでは遠隔設定の初期レベル、選んだら上書きしない', () => {
  const conf = SF.sanitizeConfig({ defaultLevel: 2 });
  assert.equal(SF.effectiveLevel(undefined, conf), 2);
  assert.equal(SF.effectiveLevel({ level: 5 }, conf), 2);
  assert.equal(SF.effectiveLevel({ level: 5, levelChosen: true }, conf), 5);
  assert.equal(SF.effectiveLevel({ level: 0, levelChosen: true }, conf), 0);
  assert.equal(SF.effectiveLevel(undefined, null), 3);
});

test('緊急停止では隠さない。終了日を過ぎても、傘は勝手に閉じない（語の受け取りと送信だけ止める）', () => {
  const before = Date.parse('2027-03-01T00:00:00+09:00');
  const after = Date.parse('2027-03-24T00:00:00+09:00');
  assert.equal(SF.stopState(SF.sanitizeConfig({})), null);
  assert.equal(SF.ended(SF.sanitizeConfig({}), before), false);
  assert.equal(SF.ended(SF.sanitizeConfig({}), after), true);
  assert.equal(SF.ended(SF.sanitizeConfig({ endDate: '2027-04-30T00:00:00+09:00' }), after), false);
  assert.equal(SF.umbrellaState({ level: 3, levelChosen: true }, SF.sanitizeConfig({}), after), 'on', '終わっても隠し続ける');
  assert.equal(SF.umbrellaState({ level: 0, levelChosen: true, clearedAt: before }, SF.sanitizeConfig({ disabled: true }), after), 'cleared', 'クリアした人は、停止中でも控えた投稿を読める');
  const d = SF.stopState(SF.sanitizeConfig({ disabled: true, disabledMessage: '調整中です' }), before);
  assert.deepEqual(d, { reason: 'disabled', message: '調整中です' });
});

test('遠隔設定で判定を変えられる（ワールド名・自動判定の回数・自動判定の扱い）', () => {
  const base = {
    level: 3,
    spoilerWords: [],
    relatedWords: [],
    sharedAuthors: new Set(),
    manualAuthors: {},
    cache: new Map(),
    relatedPostCount: () => 2,
  };
  const p = { id: '1', text: '', handle: 'a', displayName: 'ひかる@Newworld', hasMedia: true };
  assert.equal(SF.judge(p, base).action, 'show');
  assert.equal(SF.judge(p, Object.assign({}, base, { worlds: ['newworld'] })).action, 'blurMedia');
  assert.equal(SF.judge(p, Object.assign({}, base, { autoRelatedPosts: 2 })).action, 'blurMedia');
  assert.equal(SF.judge(p, Object.assign({}, base, { autoRelatedPosts: 2, autoAuthorAction: 'none' })).action, 'show');
});

test('発売からの日数と、強さを見直す節目（仕様 2.21）', () => {
  const c = SF.sanitizeConfig({ earlyAccessDate: '2027-02-19T00:00:00+09:00', releaseDate: '2027-02-23T00:00:00+09:00', endDate: '2027-03-23T00:00:00+09:00', reviewDays: [14, 7] });
  assert.deepEqual(c.reviewDays, [7, 14]);
  const at = (s) => Date.parse(s);
  assert.deepEqual(SF.dayInfo(c, at('2027-02-23T09:00:00+09:00')), { day: 1, left: 28, early: 0 });
  assert.deepEqual(SF.dayInfo(c, at('2027-03-02T12:00:00+09:00')), { day: 8, left: 21, early: 0 });
  assert.equal(SF.dayInfo(c, at('2027-02-18T23:59:00+09:00')).early, 1, '前の日');
  assert.equal(SF.dayInfo(c, at('2027-02-19T00:00:00+09:00')).early, 0, 'その日');
  assert.equal(SF.dayInfo(c, at('2026-12-22T12:00:00+09:00')).early, 59);
  assert.equal(SF.dayInfo(c, at('2027-02-20T12:00:00+09:00')).day <= 0, true, '発売前');
  assert.equal(SF.dueReview(c, {}, at('2027-02-27T12:00:00+09:00')), null, '7 日目より前は出さない');
  assert.equal(SF.dueReview(c, {}, at('2027-03-02T12:00:00+09:00')), 7);
  assert.equal(SF.dueReview(c, { reviewSeen: 7 }, at('2027-03-02T12:00:00+09:00')), null, '閉じた節目は出さない');
  assert.equal(SF.dueReview(c, { reviewSeen: 7 }, at('2027-03-09T12:00:00+09:00')), 14);
  assert.equal(SF.dueReview(c, {}, at('2027-03-09T12:00:00+09:00')), 14, '見逃した節目はまとめて最新の 1 つ');
  const bad = SF.sanitizeConfig({ releaseDate: 'そのうち', reviewDays: [0, 'x'] });
  assert.equal(bad.releaseDate, SF.DEFAULT_CONFIG.releaseDate);
  assert.deepEqual(bad.reviewDays, [7, 14, 21]);
});

test('時間を決めて閉じた傘は、時間がきたら前の強さでひらく', () => {
  const conf = SF.sanitizeConfig({});
  const t = Date.parse('2027-03-01T12:00:00+09:00');
  const closed = { level: 0, levelChosen: true, lastLevel: 5, offAt: t, offUntil: t + 3600000 };
  assert.equal(SF.effectiveLevel(closed, conf, t + 1000), 0);
  assert.equal(SF.effectiveLevel(closed, conf, t + 3600000), 5, '時間ちょうどでひらく');
  assert.equal(SF.nextTurn(closed, conf, t + 1000), t + 3600000);
  assert.equal(SF.effectiveLevel(closed, conf, t - 9 * 3600000), 5, '時計が戻ったら、長く閉じたままにせずひらく');
  // 前の強さが残っていない・壊れているときは、標準の強さでひらく
  assert.equal(SF.effectiveLevel({ level: 0, levelChosen: true, offUntil: t }, conf, t), 3);
  assert.equal(SF.effectiveLevel({ level: 0, levelChosen: true, lastLevel: 'x', offUntil: t }, conf, t), 3);
  // 時間を決めずに閉じた傘は、自分からはひらかない（クリアした人・ずっと閉じておく人）
  for (const offUntil of [null, undefined, 'いつか', NaN]) {
    assert.equal(SF.effectiveLevel({ level: 0, levelChosen: true, lastLevel: 5, offUntil }, conf, t + 1e12), 0);
  }
  // 強さが 1 以上なら、前に閉じたときの時刻が残っていても関係しない
  assert.equal(SF.effectiveLevel({ level: 1, levelChosen: true, lastLevel: 5, offUntil: t }, conf, t + 1), 1);
});

test('アーリーアクセスの日まで閉じる・その日から強くする予約（日付は遠隔設定に従い、弱めることはない）', () => {
  const conf = SF.sanitizeConfig({ earlyAccessDate: '2027-02-19T00:00:00+09:00' });
  const start = Date.parse('2027-02-19T00:00:00+09:00');
  const before = start - 1000;
  const off = { level: 0, levelChosen: true, lastLevel: 3, offUntil: 'start' };
  assert.equal(SF.effectiveLevel(off, conf, before), 0);
  assert.equal(SF.effectiveLevel(off, conf, start), 3);
  assert.equal(SF.nextTurn(off, conf, before), start);
  // 予約
  const booked = { level: 1, levelChosen: true, startLevel: 5 };
  assert.equal(SF.effectiveLevel(booked, conf, before), 1);
  assert.equal(SF.effectiveLevel(booked, conf, start), 5);
  assert.equal(SF.nextTurn(booked, conf, before), start);
  assert.equal(SF.effectiveLevel({ level: 5, levelChosen: true, startLevel: 3 }, conf, start), 5, '予約で弱めない');
  assert.equal(SF.effectiveLevel({ startLevel: 5 }, conf, start), 5, '強さを選んでいない人の予約も効く');
  // 前の晩に閉じて、日付が変わってから自分でひらいた人にも、予約した強さで守る（前の強さに戻り、予約も消えていた）
  const overnight = SF.changeSettings({ level: 3, levelChosen: true, startLevel: 5 }, { level: 0, offUntil: start + 6 * 3600000 }, conf, before);
  assert.equal(SF.reopenLevel(overnight, conf, before), 3);
  assert.equal(SF.reopenLevel(overnight, conf, start), 5);
  assert.equal(SF.reopenLevel({ lastLevel: 5, startLevel: 3 }, conf, start), 5, '予約で弱めない');
  // 予約があっても、「ずっと」閉じた傘はひらかない
  assert.equal(SF.effectiveLevel({ level: 0, levelChosen: true, startLevel: 5 }, conf, start), 0);
  // 日付が延びたら、予約も延びる
  const later = SF.sanitizeConfig({ earlyAccessDate: '2027-03-05T00:00:00+09:00', endDate: '2027-04-10T00:00:00+09:00' });
  assert.equal(SF.effectiveLevel(booked, later, start), 1);
  assert.equal(SF.nextTurn(booked, later, start), Date.parse('2027-03-05T00:00:00+09:00'));
  assert.equal(SF.sanitizeConfig({ earlyAccessDate: 'そのうち' }).earlyAccessDate, SF.DEFAULT_CONFIG.earlyAccessDate);
});

test('次に自分から変わる時刻: 提供の終わりも含める。止まっているあいだは何も変わらない', () => {
  const conf = SF.sanitizeConfig({});
  const end = Date.parse(conf.endDate);
  const t = Date.parse('2027-03-01T12:00:00+09:00');
  assert.equal(SF.nextTurn({ level: 3, levelChosen: true }, conf, t), end);
  assert.equal(SF.nextTurn({ level: 3, levelChosen: true }, conf, end), null);
  assert.equal(SF.nextTurn({ level: 0, levelChosen: true, lastLevel: 3, offUntil: t + 1000 }, conf, t), t + 1000);
  assert.equal(SF.nextTurn({ level: 0, levelChosen: true, lastLevel: 3, offUntil: t + 1000 }, SF.sanitizeConfig({ disabled: true }), t), null);
});

test('傘の状態: 閉じている・クリアした・ひらいている', () => {
  const conf = SF.sanitizeConfig({});
  const t = Date.parse('2027-03-01T12:00:00+09:00');
  const s = (o) => SF.umbrellaState(Object.assign({ levelChosen: true }, o), conf, t);
  assert.equal(s({ level: 3 }), 'on');
  assert.equal(s({ level: 0 }), 'off');
  assert.equal(s({ level: 0, clearedAt: t - 1000 }), 'cleared');
  assert.equal(s({ level: 3, clearedAt: t - 1000 }), 'on', 'ひらき直したら、クリアの印は見ない');
  // 発売前に閉じた傘（以前の版は、閉じるたびにクリアの印を付けていた）は、クリアしたことにしない
  assert.equal(s({ level: 0, clearedAt: Date.parse('2026-12-20T00:00:00+09:00') }), 'off');
  assert.equal(SF.umbrellaState({ level: 3, levelChosen: true }, SF.sanitizeConfig({ disabled: true }), t), 'stopped');
});

test('設定の変え方: 閉じた・ひらいたの記録は、強さを選んだときにまとめて付け直す', () => {
  const conf = SF.sanitizeConfig({});
  const t = Date.parse('2027-03-01T12:00:00+09:00');
  const base = { sendMetrics: true, palette: 'pink', level: 5, levelChosen: true };
  const closed = SF.changeSettings(base, { level: 0, offUntil: t + 3600000 }, conf, t);
  assert.deepEqual(closed, { sendMetrics: true, palette: 'pink', level: 0, levelChosen: true, lastLevel: 5, offAt: t, offUntil: t + 3600000 });
  assert.equal(base.level, 5, '元の設定は書き換えない');
  // 閉じる長さだけを変えても、閉じた時刻と前の強さは残る
  assert.deepEqual(SF.changeSettings(closed, { offUntil: null }, conf, t + 60000), Object.assign({}, closed, { offUntil: null }));
  // もう一度オフを選んでも、前の強さは「オフ」にならない
  assert.equal(SF.changeSettings(closed, { level: 0 }, conf, t + 60000).lastLevel, 5);
  // クリアした
  const cleared = SF.changeSettings(closed, { level: 0, clearedAt: t + 1, offAt: closed.offAt }, conf, t + 1);
  assert.equal(SF.umbrellaState(cleared, conf, t + 2), 'cleared');
  assert.equal(SF.effectiveLevel(cleared, conf, t + 1e10), 0, 'クリアしたら、自分からはひらかない');
  // ひらく: 前の記録は残さない
  assert.deepEqual(SF.changeSettings(cleared, { level: 3 }, conf, t + 5), { sendMetrics: true, palette: 'pink', level: 3, levelChosen: true, lastLevel: 5 });
  // 時間がきてひらいたあとに閉じ直すと、そのとき使っていた強さを覚える
  const again = SF.changeSettings(closed, { level: 0 }, conf, t + 2 * 3600000);
  assert.equal(again.lastLevel, 5);
  assert.equal('offUntil' in again, false);
  // 予約は、その日が来る前なら強さを変えても残り、来たあとに選び直したら終わる
  const before = Date.parse('2027-02-01T00:00:00+09:00');
  const booked = SF.changeSettings({ level: 1, levelChosen: true }, { startLevel: 5 }, conf, before);
  assert.equal(SF.changeSettings(booked, { level: 2 }, conf, before).startLevel, 5);
  const loosened = SF.changeSettings(booked, { level: 1 }, conf, t);
  assert.equal('startLevel' in loosened, false);
  assert.equal(SF.effectiveLevel(loosened, conf, t), 1, '自分で弱めたら、予約で上げ直さない');
});

test('先の時刻の言い方: きょうは時刻だけ、あしたは「あしたの」、その先は日付と曜日', () => {
  const at = (...a) => new Date(...a).getTime();
  const now = at(2027, 1, 18, 13, 5);
  assert.equal(SF.timeText(at(2027, 1, 18, 15, 20), now), '15:20');
  assert.equal(SF.timeText(at(2027, 1, 19, 6, 0), now), 'あしたの 6:00');
  assert.equal(SF.timeText(at(2027, 1, 19, 0, 0), now), 'あしたの 0:00');
  assert.equal(SF.timeText(at(2027, 1, 20, 0, 0), now), '2/20(土)');
  assert.equal(SF.levelName(5), 'がっちり');
  assert.equal(SF.levelName(4), 'ふつう＋', '間の強さも、番号ではなく呼び名で言う');
});

test('アーリーアクセスの日から強くする予約を、すすめるとき・すすめないとき', () => {
  const c = SF.sanitizeConfig(null);
  const start = SF.startTime(c);
  const D = 86400000;
  const at = (level, days, more) => SF.startOffer(Object.assign({ levelChosen: true, level }, more), c, start - days * D);
  // ゆるめている人には、いつでも「ふつう」
  assert.equal(at(1, 60), 3);
  assert.equal(at(2, 60), 3);
  assert.equal(at(1, 3), 3);
  // ふつうの人には、2 週間前から「がっちり」
  assert.equal(at(3, 15), null);
  assert.equal(at(3, 14), 5);
  assert.equal(at(4, 1), 5);
  assert.equal(at(5, 1), null, 'もう一番強い');
  assert.equal(SF.startOffer({}, c, start - 10 * D), 5, 'まだ選んでいない人（標準の強さ）にもすすめる');
  // 断った強さは、続けてすすめない
  assert.equal(at(1, 60, { startAsked: 3 }), null);
  assert.equal(at(3, 5, { startAsked: 5 }), null);
  assert.equal(at(3, 5, { startAsked: 3 }), 5);
  // 予約した・傘を閉じている・当日になった
  assert.equal(at(1, 60, { startLevel: 3 }), null);
  assert.equal(at(3, 5, { startLevel: 3 }), 5, 'いまの強さ以下の予約は、すすめる邪魔をしない');
  assert.equal(at(0, 60, { offUntil: 'start', lastLevel: 1 }), null);
  assert.equal(at(1, 0), null);
  assert.equal(at(1, -3), null);
});

test('遠隔設定の目印: 閉じていないものは使わない（続けて書いた CSS を飲み込み、隠すしくみが丸ごと止まるため）', () => {
  const pick = (article) => SF.sanitizeConfig({ selectors: { article } }).selectors.article;
  for (const s of ['article[data-testid="tweet', 'article /*', 'article) , (b', 'article{}', 'a[b', 'a:is(b', 'a\\\\'.slice(0, 2), "a[b='c]"]) assert.equal(pick(s), SF.DEFAULT_CONFIG.selectors.article, s);
  for (const s of ['article', 'article[data-testid="(x"]', 'div:is([a="]"], b:not(c d)) > e', "a[title='「」']"]) assert.equal(pick(s), s);
  // 同梱の目印は、サーバーの確かめ方でもすべて通る（そのまま遠隔設定に写して直せるように）
  for (const [k, v] of Object.entries(SF.DEFAULT_CONFIG.selectors)) if (v.length <= 500) assert.equal(SF.sanitizeConfig({ selectors: { [k]: v } }).selectors[k], v, k);
});
