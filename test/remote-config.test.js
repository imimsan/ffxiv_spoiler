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

test('停止: 緊急停止と終了日（同梱の終了日でも止まる）', () => {
  const before = Date.parse('2027-03-01T00:00:00+09:00');
  const after = Date.parse('2027-03-24T00:00:00+09:00');
  assert.equal(SF.stopState(SF.sanitizeConfig({}), before), null);
  assert.equal(SF.stopState(SF.sanitizeConfig({}), after).reason, 'ended');
  assert.equal(SF.stopState(SF.sanitizeConfig({ endDate: '2027-04-30T00:00:00+09:00' }), after), null);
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
  const c = SF.sanitizeConfig({ releaseDate: '2027-02-23T00:00:00+09:00', endDate: '2027-03-23T00:00:00+09:00', reviewDays: [14, 7] });
  assert.deepEqual(c.reviewDays, [7, 14]);
  const at = (s) => Date.parse(s);
  assert.deepEqual(SF.dayInfo(c, at('2027-02-23T09:00:00+09:00')), { day: 1, left: 28 });
  assert.deepEqual(SF.dayInfo(c, at('2027-03-02T12:00:00+09:00')), { day: 8, left: 21 });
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
