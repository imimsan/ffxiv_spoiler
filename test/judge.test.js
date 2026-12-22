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
  assert.equal(SF.judge(named, c).action, 'hide');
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

test('自動で見つけた人も、強さ 3 は画像だけ、4 からは画面の説明のとおりまるごと隠す', () => {
  const c = ctx({ level: 4, relatedPostCount: (h) => (h === 'often' ? 3 : 0) });
  assert.equal(SF.authorStatus('often', 'さとう', c), 'auto');
  assert.equal(SF.authorStatus('ff_xiv_jp', '公式', c), 'confirmed');
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), c).action, 'hide');
  assert.equal(SF.judge(post({ handle: 'rika', displayName: 'りか@Tiamat' }), c).action, 'hide');
  const usual = ctx({ level: 3, relatedPostCount: c.relatedPostCount });
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), usual).action, 'show');
  assert.equal(SF.judge(post({ handle: 'often', hasMedia: true }), usual).action, 'blurMedia');
  // 確定: レベル 4 なら丸ごと隠す
  assert.equal(SF.judge(post({ handle: 'ff_xiv_jp', text: 'こんにちは' }), c).action, 'hide');
  c.manualAuthors.often = true;
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), c).action, 'hide');
});

test('FF14 勢の 3 種類: 自分で登録した人はオフ以外のどのレベルでも丸ごと隠す。共有と自動はレベル 3 で画像だけ・4 からまるごと', () => {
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
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), at(3)).action, 'show');
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), at(4)).action, 'hide');
  assert.equal(SF.judge(post({ handle: 'often', text: 'こんにちは' }), at(5)).action, 'hide');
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

test('書き方を変えた語でも見つける（記号・絵文字・見えない文字・伸ばす字・小さい字・1 文字の伏せ字）', () => {
  const words = ['ヴァルド', 'ゼーン', 'ミルシェ', '白銀ノ塔'];
  const find = (text) => SF.matchWords(SF.normalize(text), words);
  const variants = {
    ヴァルド: [
      ...['ヴァ・ルド', 'ヴ/ァ/ル/ド', 'ヴァ🔥ルド', 'ヴァ\u200bル\u200bド', 'う゛ぁるど', 'バルド', 'ヴァァァルド', 'ヴァ○ド', 'ヴ*ルド', '○ァルド'],
      ...['ヴァ👍🏻ルド', 'ヴァ🇯🇵ルド', 'ヴァ☆ルド', 'ヴァ♡ルド', 'ヴァ♪ルド', 'ヴ+ァ+ル+ド', 'ヴァ•ルド', 'ヴァ…ルド', 'ヴァ(ル)ド', 'ヴァ!ルド', 'ヴァ、ルド'],
    ],
    ゼーン: ['ゼ〜ン', 'ゼーーン', 'ゼ―ン'],
    ミルシェ: ['ミルシエ', 'みるしぇ'],
    白銀ノ塔: ['白銀・の・塔', '白○の塔', '白銀\u{E0100}の塔'],
  };
  for (const [w, list] of Object.entries(variants)) for (const v of list) assert.deepEqual(find(`まさか${v}が`), [w], v);
  // 戻り値は、いつも元の語（「この語を外す」「この語は間違い」で、そのまま使う）
  assert.deepEqual(find('ヴァルドとミルシエ'), ['ヴァルド']);
});

test('文をまたいだだけの並び・短い語・伏せ字が 2 つある語には当てない。外した語にも当てない', () => {
  const words = ['ヴァルド', 'ゼーン', 'ルカ', 'スルト', 'ザイラス', 'noir'];
  const find = (text, ignored) => SF.matchWords(SF.normalize(text), words, ignored);
  const others = ['スル。ト', '「スル」「ト」', 'ヴ○○ド', 'ゼンマイ', 'ル・カ', '今日のお昼はオムライス'];
  // 箇条書きの印・URL の区切りをまたいだ文字を、伏せ字や書き方のゆれと取り違えない
  others.push('今日やること ○イラスト ○掃除', '* イラストの練習', 'https://example.com/no-iron_shirt');
  for (const t of others) assert.deepEqual(find(t), [], t);
  assert.deepEqual(find('ヴァ・ルド', new Set(['ヴァルド'])), []);
  assert.deepEqual(find('ヴァ○ド', new Set(['ヴァルド'])), []);
  assert.deepEqual(find('ヴァルド', new Set(['ヴァルド'])), []);
});

test('リポストした人が FF14 勢でも、元の投稿の画像を隠す', () => {
  const p = post({ handle: 'g_artist', hasMedia: true, text: '描きました' });
  assert.equal(SF.judge(p, ctx()).action, 'show');
  const r = SF.judge(Object.assign(p, { repostedBy: 'ff_xiv_jp' }), ctx());
  assert.equal(r.action, 'blurMedia');
  assert.equal(r.reason, 'author');
});

test('自分で登録した FF14 勢がリポストした投稿も隠す', () => {
  const c = ctx({ manualAuthors: { ff_fan: true } });
  assert.equal(SF.judge(post({ text: '猫', repostedBy: 'ff_fan' }), c).action, 'hide');
  assert.equal(SF.judge(post({ text: '猫', repostedBy: 'someone' }), c).action, 'show');
});

// 空白を取ってから探すので、「OFF 14:00」が ff14 に見えていた（サッカーの告知やセールの投稿がたたまれ、3 件で「FF14 をしている人」になっていた）
test('「KICK OFF 14:00」「50%OFF 14日」は、FF14 の話題とみなさない', () => {
  const j = (rawText) => SF.judge(post({ text: rawText, rawText }), ctx({ level: 2 }));
  for (const t of ['KICK OFF 14:00', 'KICKOFF14:00', '全品50%OFF 14日まで', 'ＯＦＦ　１４時から', 'STAFF 14名', 'Take off 14:30', 'PLAYOFF 14年ぶり']) {
    const r = j(t);
    assert.equal(r.action, 'show', t);
    assert.equal(!!r.related, false, `${t}: 話題の投稿として数えない`);
  }
  for (const t of ['#FF14', 'ＦＦ１４はじめました', 'FF 14 楽しい', 'F F 1 4', 'FF-14', '#PlayFF14', '#thankyouFF14', 'PS5でFF14', '今日からFF14 14:00集合']) assert.equal(j(t).reason, 'related', t);
});

test('名前のサーバー名: 「@animate」のように、別の英単語の頭が同じだけの人は数えない', () => {
  const { worlds } = SF.DEFAULT_CONFIG;
  const status = (displayName) => SF.authorStatus('someone', displayName, ctx({ worlds }));
  for (const n of ['ゆき@animate通い', 'けん@animation勉強中', 'そら@Ultimate練習中', 'もえ@Titanic', 'あお@hadestown観たい', 'さとう']) assert.equal(status(n), null, n);
  for (const n of ['もぐ@Tiamat', 'もぐ＠Tiamat鯖', 'もぐ @ Tiamat / Gaia', 'Mog@TitanEU', 'もぐ@TIAMAT', 'もぐ@tiamatに引っ越し', 'もぐ@絵描き@Tiamat', 'もぐ@animate通い@Tiamat']) assert.equal(status(n), 'auto', n);
});

test('「ヴ」のある語は、1 文字ずつ記号でくぎっても見つける', () => {
  for (const text of ['ヴ！ァ！ル！ド！', 'ヴ-ァ-ル-ド', 'ヴ・ァ・ル・ド', 'ヴ ァ ル ド']) assert.equal(SF.judge(post({ text }), ctx({ level: 1 })).reason, 'spoiler', text);
});

test('もとから物にある名前（@constructor など）の人を、「隠さない人」と取り違えない', () => {
  for (const handle of ['constructor', 'tostring', 'valueof', '__proto__']) {
    assert.equal(SF.trustOf(handle, ctx({ trustedAuthors: {} })), 0, handle);
    assert.equal(SF.judge(post({ handle, text: '#FF14' }), ctx({ trustedAuthors: {} })).reason, 'related', handle);
  }
});
