const test = require('node:test');
const assert = require('node:assert/strict');
const SF = require('./load-shared.js');

function ctx(over = {}) {
  return Object.assign(
    {
      level: 3,
      spoilerWords: ['ヴァルド'],
      relatedWords: ['ff14', 'エオルゼア'],
      ignoredWords: new Set(),
      sharedAuthors: new Set(['ff_xiv_jp']),
      manualAuthors: {},
      manualHidden: new Set(),
      cache: new Map(),
      relatedPostCount: () => 0,
    },
    over
  );
}

function post(over = {}) {
  return Object.assign(
    { id: '1', quotedId: null, text: '', handle: 'someone', displayName: 'さとう', hasMedia: false },
    over,
    over.text !== undefined ? { text: SF.normalize(over.text) } : {}
  );
}

test('オフなら何もしない', () => {
  const r = SF.judge(post({ text: 'ヴァルドが…' }), ctx({ level: 0 }));
  assert.equal(r.action, 'show');
  assert.equal(r.stage, 'off');
});

test('レベル 1: 確定語は隠し、関連語は隠さない', () => {
  const c = ctx({ level: 1 });
  const hit = SF.judge(post({ text: 'まさかゔぁるどが' }), c);
  assert.equal(hit.action, 'hide');
  assert.equal(hit.reason, 'spoiler');
  assert.deepEqual(hit.matched, ['ヴァルド']);
  assert.equal(SF.judge(post({ text: '今日もＦＦ１４' }), c).action, 'show');
});

test('レベル 2: 関連語（ハッシュタグ含む）も隠す', () => {
  const r = SF.judge(post({ text: 'ログインした #FF14' }), ctx({ level: 2 }));
  assert.equal(r.action, 'hide');
  assert.equal(r.reason, 'related');
});

test('レベル 3: FF14 勢の画像だけぼかし、本文だけなら表示', () => {
  const c = ctx({ level: 3 });
  const media = SF.judge(post({ handle: 'ff_xiv_jp', hasMedia: true, text: 'お知らせ' }), c);
  assert.equal(media.action, 'blurMedia');
  assert.equal(media.reason, 'author');
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp', text: 'お知らせ' }), c).action, 'show');
  // FF14 勢以外の画像のみ投稿はレベル 4 まで表示（既知の穴）
  assert.equal(SF.judge(post({ hasMedia: true }), ctx({ level: 4 })).action, 'show');
});

test('レベル 4: FF14 勢の投稿を全部隠す', () => {
  const r = SF.judge(post({ handle: 'ff_xiv_jp', text: 'お知らせ' }), ctx({ level: 4 }));
  assert.equal(r.action, 'hide');
  assert.equal(r.reason, 'author');
});

test('レベル 5: すべての画像をぼかす', () => {
  const r = SF.judge(post({ hasMedia: true, text: '猫' }), ctx({ level: 5 }));
  assert.equal(r.action, 'blurMedia');
  assert.equal(r.reason, 'mediaAll');
});

test('引用元の投稿者が FF14 勢でも対象', () => {
  const r = SF.judge(post({ quotedHandle: 'ff_xiv_jp', text: 'これ' }), ctx({ level: 4 }));
  assert.equal(r.action, 'hide');
});

test('手動登録は自動判定・共有リストより優先する', () => {
  const c = ctx({ level: 4, manualAuthors: { ff_xiv_jp: false, friend: true } });
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp' }), c).action, 'show');
  assert.equal(SF.judge(post({ handle: 'friend' }), c).action, 'hide');
  const named = post({ handle: 'abc', displayName: 'ひかる@Tiamat', hasMedia: true });
  assert.equal(SF.judge(named, c).action, 'blurMedia');
  c.manualAuthors.abc = false;
  assert.equal(SF.judge(named, c).action, 'show');
});

test('自動判定: 表示名の @ワールド名・関連語、関連語つき投稿 3 回', () => {
  const c = ctx({ level: 4 });
  assert.ok(SF.isFF14Author('a', 'ひかる@Gungnir', c));
  assert.ok(SF.isFF14Author('a', 'ひかる｜FF14', c));
  assert.ok(SF.isFF14Author('ff14_hikaru', 'ひかる', c));
  // 「@」なしの一般語は拾わない
  assert.ok(!SF.isFF14Author('a', 'Titan 好き', c));
  assert.ok(!SF.isFF14Author('a', 'ひかる', ctx({ relatedPostCount: () => 2 })));
  assert.ok(SF.isFF14Author('a', 'ひかる', ctx({ relatedPostCount: () => 3 })));
});

test('「間違った語」にした語は使わない', () => {
  const c = ctx({ level: 1, ignoredWords: new Set(['ヴァルド']) });
  assert.equal(SF.judge(post({ text: 'ヴァルド' }), c).action, 'show');
});

test('キャッシュ: 投稿 ID・引用元 ID・手動で隠した投稿', () => {
  const c = ctx({ level: 1 });
  c.cache.set('10', { action: 'hide', reason: 'spoiler' });
  const r = SF.judge(post({ id: '10', text: '無関係' }), c);
  assert.equal(r.action, 'hide');
  assert.equal(r.stage, 'cache');
  const q = SF.judge(post({ id: '11', quotedId: '10', text: '無関係' }), c);
  assert.equal(q.action, 'hide');
  assert.equal(q.reason, 'quote');
  c.manualHidden.add('12');
  assert.equal(SF.judge(post({ id: '12' }), c).reason, 'manual');
  assert.equal(SF.judge(post({ id: '13', quotedId: '12' }), c).reason, 'quote');
});

test('段階: キーワードで決まらなければ投稿者、最後は end', () => {
  assert.equal(SF.judge(post({ text: 'ヴァルド' }), ctx()).stage, 'keyword');
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp', hasMedia: true }), ctx()).stage, 'author');
  assert.equal(SF.judge(post({ text: '猫' }), ctx()).stage, 'end');
});

test('関連語ありの印（自動判定の集計用）', () => {
  assert.equal(SF.judge(post({ text: 'エオルゼア' }), ctx({ level: 1 })).related, true);
  assert.equal(SF.judge(post({ text: '猫' }), ctx({ level: 1 })).related, false);
});

test('自動判定の候補は画像のぼかしまで。丸ごと隠すのは手動・共有で確定した人だけ', () => {
  const c = ctx({ level: 4, relatedPostCount: (h) => (h === 'often' ? 3 : 0) });
  assert.equal(SF.authorStatus('often', 'さとう', c), 'auto');
  assert.equal(SF.authorStatus('ff_xiv_jp', '公式', c), 'confirmed');
  // 候補: 本文だけなら表示、画像はぼかす（レベル 4 でも）
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), c).action, 'show');
  assert.equal(SF.judge(post({ handle: 'often', hasMedia: true }), c).action, 'blurMedia');
  assert.equal(SF.judge(post({ handle: 'rika', displayName: 'りか@Tiamat' }), c).action, 'show');
  // 確定: レベル 4 なら丸ごと隠す
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp', text: 'こんにちは' }), c).action, 'hide');
  c.manualAuthors.often = true;
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), c).action, 'hide');
});

test('FF14 勢の 3 種類: 自分で登録した人はオフ以外のどのレベルでも丸ごと隠す。共有はレベル 3 でぼかし・4 で隠す。自動の候補はぼかしまで', () => {
  const at = (level) => ctx({ level, manualAuthors: { mine: true, notff: false }, relatedPostCount: (h) => (h === 'often' ? 3 : 0) });
  for (const level of [1, 2, 3, 4, 5]) {
    const r = SF.judge(post({ handle: 'mine', text: 'こんにちは' }), at(level));
    assert.equal(r.action, 'hide', `自分で登録: レベル ${level}`);
    assert.equal(r.reason, SF.REASON.AUTHOR);
    // 引用元が自分で登録した人でも隠す
    assert.equal(SF.judge(post({ handle: 'x', quotedHandle: 'mine', text: 'こんにちは' }), at(level)).action, 'hide');
  }
  assert.equal(SF.authorStatus('mine', '', at(3)), 'manual');
  assert.equal(SF.judge(post({ handle: 'mine', text: 'こんにちは' }), at(0)).action, 'show', 'オフなら隠さない');
  // 「FF14 勢ではない」にした人は、共有リストに入っていても隠さない
  assert.equal(SF.judge(post({ handle: 'notff', text: 'こんにちは', hasMedia: true }), at(4)).action, 'show');
  // 共有で確定した人
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp', text: 'こんにちは' }), at(2)).action, 'show');
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp', text: 'こんにちは' }), at(3)).action, 'show');
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp', hasMedia: true }), at(3)).action, 'blurMedia');
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp', text: 'こんにちは' }), at(4)).action, 'hide');
  // 自動の候補
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), at(5)).action, 'show');
  assert.equal(SF.judge(post({ handle: 'often', hasMedia: true }), at(3)).action, 'blurMedia');
});

test('配慮タグ（#ネタバレ注意 など）はレベル 1 から隠し、「#ネタバレなし」は隠さない（仕様 2.21）', () => {
  for (const text of ['今夜の感想 #ネタバレ注意', '最後泣いた #ネタバレあり', '#ネタバレ含む 考察まとめ', 'ネタバレ注意です！']) {
    const r = SF.judge(post({ text }), ctx({ level: 1, spoilerWords: [] }));
    assert.equal(r.action, SF.ACTION.HIDE, text);
    assert.equal(r.reason, SF.REASON.CARE, text);
    assert.equal(r.matched, undefined, '「間違った語」の報告に使わない');
  }
  assert.equal(SF.judge(post({ text: '感想です #ネタバレなし' }), ctx({ level: 1, spoilerWords: [] })).action, SF.ACTION.SHOW);
  assert.equal(SF.judge(post({ text: '#ネタバレ注意' }), ctx({ level: 0 })).action, SF.ACTION.SHOW, 'オフなら隠さない');
  assert.equal(SF.judge(post({ text: '#ネタバレ注意' }), ctx({ level: 1, careTags: false, spoilerWords: [] })).action, SF.ACTION.SHOW);
});

// 隠した理由は、作る側の呼び名（確定語・関連語・FF14 勢）ではなく、何が起きたかを言う文で出す（2026-12-20 決定）
test('理由の言葉: 確定語・関連語・FF14 勢は文で言い、語そのものは出さない', () => {
  assert.equal(SF.REASON_LABEL.spoiler, 'ネタバレとして登録された語が入っています');
  assert.equal(SF.REASON_LABEL.related, 'FF14の話題の語が入っています');
  assert.equal(SF.REASON_LABEL.author, 'FF14をプレイしている人の投稿です');
  assert.equal(SF.REASON_CAUSE.spoiler, 'ネタバレとして登録された語が入っていたため');
  assert.equal(SF.REASON_LABEL.reported, 'ほかの人が「ネタバレが見えた」と報告', 'ほかの理由は変えない');
  for (const v of Object.values(SF.REASON_LABEL)) assert.doesNotMatch(v, /確定語|関連語|FF14 勢/);
});
