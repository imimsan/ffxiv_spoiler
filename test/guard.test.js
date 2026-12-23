// 投稿の外のネタバレ（タブの題名・通知・ニュース・画像の一覧・拡大表示）と、更新したときの交代
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, sleep, closeAll, hideTab } = require('./content-harness.js');

test.afterEach(closeAll);

const post = (id, handle, text) => `<div data-testid="cellInnerDiv"><article data-testid="tweet"><div><div data-testid="User-Name"><a href="/${handle}"><span>${handle}</span></a>
  <a href="/${handle}"><span>@${handle}</span></a><a href="/${handle}/status/${id}"><time>1分</time></a></div><div data-testid="tweetText" lang="ja" dir="auto"><span>${text}</span></div><div role="group"><button>1</button></div></div></article></div>`;
const html = (title, main) => `<!doctype html><html lang="ja"><head><title>${title}</title></head><body><main role="main">${main}</main></body></html>`;
const wait = async (f, ms = 8000) => {
  for (let t = 0; t < ms; t += 50) {
    if (f()) return true;
    await sleep(50);
  }
  return false;
};

test('投稿の外: ネタバレ語のある 1 行だけを隠し、「表示する」で開いた行は描き直されても隠さない', async () => {
  const h = await open({
    html: html('通知 / X', `<div id="n"><div dir="auto" id="a">ヴァルドの死亡にファン騒然</div><div dir="auto" id="b">新作アニメ発表</div>
      <div id="c"><div>ヴァル</div><div>ドーナツ</div></div><p id="d">#<a href="/hashtag/x">ヴァ・ルド</a> の話</p><input value="ヴァルド"><nav id="e"><div>ヴァルド</div></nav></div>`),
  });
  const $ = (s) => h.w.document.querySelector(s);
  assert.ok(await wait(() => $('#a').dataset.sfStray), '語のある行を隠す');
  assert.equal($('#b').dataset.sfStray, undefined);
  assert.equal($('#c').querySelector('[data-sf-stray]'), null, 'となりの行とまたいだ並びは数えない');
  assert.equal($('#d').dataset.sfStray, 'hide', 'リンクだけでなく、その文ごと隠す');
  assert.equal($('#e').querySelector('[data-sf-stray]'), null, 'メニューは見ない');
  assert.ok(!$('#a').querySelector('.sf-stray').textContent.includes('ヴァルド'), '語そのものは出さない');
  $('#a').querySelector('.sf-stray').click();
  assert.equal($('#a').dataset.sfStray, undefined);
  $('#n').insertAdjacentHTML('beforeend', '<div dir="auto" id="a2">ヴァルドの死亡にファン騒然</div><div dir="auto" id="f">ヴァルド続報</div>');
  assert.ok(await wait(() => $('#f').dataset.sfStray));
  assert.equal($('#a2').dataset.sfStray, undefined, '開いた文は、描き直されても隠さない');
  $('#f').firstChild.data = '晴れ';
  assert.ok(await wait(() => !$('#f').dataset.sfStray), '別の文に変わったら出す');
  await h.set({ settings: { level: 0, levelChosen: true } });
  assert.ok(await wait(() => !h.w.document.querySelector('[data-sf-stray], .sf-stray')), 'オフにすると元に戻る');
});

test('投稿の外: 投稿と同じ行にある文字も隠す（投稿だけの行は見張りを省くので、となりの文字を見落とさないこと）', async () => {
  const h = await open({ html: html('ホーム / X', post('1', 'neko', '晴れ')) });
  const d = h.w.document;
  const row = (extra, id) => `<div data-testid="cellInnerDiv"><div>${extra}<div>${post(id, 'inu', '雨')}</div></div></div>`;
  d.querySelector('main').insertAdjacentHTML('beforeend', row('<div dir="auto" id="near">ヴァルドの話題</div>', '2') + row('', '3'));
  assert.ok(await wait(() => d.getElementById('near').dataset.sfStray === 'hide'));
  assert.ok(await wait(() => d.querySelectorAll('article[data-sf-action="show"]').length === 3));
  assert.equal(d.querySelectorAll('.sf-stray').length, 1);
});

// 新しい X の投稿欄は、文字の見えない textarea と、同じ文字を描いた面の組。面は入力欄ではないので、書いている文が 1 行のカバーで隠れていた（2026-12-23 の報告）
test('投稿の外: 自分がいま書いている文は、入力欄の外に描かれていても隠さない。ほかの人の文は隠す', async () => {
  const h = await open({
    html: html('ホーム / X', `<div role="dialog"><div><div id="m" dir="auto" aria-hidden="true"></div><textarea id="t" aria-label="いまどうしてる？"></textarea></div><button>ポスト</button></div>
      <div id="p" contenteditable="plaintext-only"><div>ヴァルドだった</div></div><div dir="auto" id="o">ヴァルドがよかったと言う人が続出</div>`),
  });
  const $ = (s) => h.w.document.querySelector(s);
  const type = (v) => {
    $('#t').value = v;
    $('#m').textContent = `${v}\u200b`; // 高さをそろえるための、見えない字が付く
    $('#t').dispatchEvent(new h.w.Event('input', { bubbles: true }));
  };
  assert.ok(await wait(() => $('#o').dataset.sfStray), 'ほかの人の文は隠す');
  type('ヴァルドがよかった');
  await sleep(600);
  assert.equal($('#m').dataset.sfStray, undefined, '書いている文は隠さない');
  assert.equal($('#p').querySelector('[data-sf-stray]'), null, '文字だけを書ける欄も入力欄');
  assert.equal($('#o').dataset.sfStray, 'hide', '書いた語が入っていても、ほかの人の文は隠れたまま');
  // 面のほうが先に描かれて隠したときも、打った文字が欄に入ったらもどす
  $('#t').value = '';
  $('#m').textContent = 'ヴァルドの続き';
  assert.ok(await wait(() => $('#m').dataset.sfStray), '欄にない文なら隠す');
  type('ヴァルドの続き');
  assert.ok(await wait(() => !$('#m').dataset.sfStray && !$('#m').querySelector('.sf-stray')), 'もどす');
});

test('投稿の外: 設定・メッセージの画面には手を付けない', async () => {
  for (const url of ['https://x.com/settings/muted_keywords', 'https://x.com/messages/1-2', 'https://x.com/i/chat/1']) {
    const h = await open({ url, html: html('X', `<div dir="auto" id="a">ヴァルド</div>${post('1', 'neko', 'ヴァルドの話')}`) });
    assert.ok(await wait(() => h.w.document.querySelector('[data-sf-done]')), url);
    await sleep(100);
    assert.equal(h.w.document.querySelector('[data-sf-stray]'), null, url);
  }
});

test('題名: 隠した投稿の本文をタブに出さない。通知の数は残し、「表示する」で元に戻す', async () => {
  const title = '(3) Xユーザーのひかるさん: 「ヴァルドが裏切ってた」 / X';
  const h = await open({ url: 'https://x.com/hikaru/status/1001', html: html(title, post('1001', 'hikaru', 'ヴァルドが裏切ってた')) });
  const doc = h.w.document;
  assert.ok(await wait(() => doc.title === '(3) ネタバレの可能性があります / X'), doc.title);
  doc.title = title.replace('(3)', '(4)'); // X が通知の数を書き直した
  assert.ok(await wait(() => doc.title === '(4) ネタバレの可能性があります / X'), doc.title);
  [...doc.querySelectorAll('.sf-ph button')].find((b) => b.textContent === '表示する').click();
  assert.ok(await wait(() => doc.title === title.replace('(3)', '(4)')), doc.title);
});

test('題名: ふつうの投稿とほかのページの題名は変えない', async () => {
  const h = await open({ url: 'https://x.com/hikaru/status/1002', html: html('Xユーザーのひかるさん: 「晴れ」 / X', post('1002', 'hikaru', '晴れ')) });
  assert.ok(await wait(() => h.w.document.querySelector('[data-sf-done]')));
  assert.equal(h.w.document.title, 'Xユーザーのひかるさん: 「晴れ」 / X');
});

// 語が題名に出てこないとき（名前や断り書きで隠した投稿）は、投稿そのものを見て決める。裏のタブでは、判定が見るまで進まない
const NAMED = (name, text) => post('1003', 'hikaru', text).replace('<span>hikaru</span>', `<span>${name}</span>`);
for (const [what, name, text] of [['名前で見つけた人', 'ひかる@Tiamat', 'あの人が裏切った'], ['1 行目が「ネタバレ」だけ', 'ひかる', 'ネタバレ\nあの人が裏切った']]) {
  const title = `Xユーザーの${name}さん: 「${text.replace('\n', ' ')}」 / X`;
  const masked = 'ネタバレの可能性があります / X';
  const settings = { level: 4, levelChosen: true };
  const url = 'https://x.com/hikaru/status/1003';

  test(`題名: 裏のタブで X が投稿の中身や題名を書き直しても、本文を出さない（${what}）`, async () => {
    const h = await open({ url, settings, html: html(title, NAMED(name, text)) });
    const doc = h.w.document;
    assert.ok(await wait(() => doc.title === masked), doc.title);
    hideTab(h, true);
    doc.querySelector('[data-testid="tweetText"]').append(doc.createElement('span')); // 描いたまま待つ投稿になる（data-sf-done が外れる）
    await sleep(50);
    assert.equal(doc.querySelector('article').dataset.sfDone, undefined);
    doc.title = `(1) ${title}`;
    assert.ok(await wait(() => doc.title === `(1) ${masked}`), doc.title);
    hideTab(h, false);
    await sleep(100);
    assert.equal(doc.title, `(1) ${masked}`);
  });

  test(`題名: 裏で開いたタブでは、見る前から本文を出さない（${what}）`, async () => {
    // X は、題名を先に書き、投稿をあとから描く
    const h = await open({ url, settings, hidden: true, html: html(title, '') });
    const doc = h.w.document;
    await sleep(200);
    doc.querySelector('main').insertAdjacentHTML('beforeend', post('77', 'neko', '前の投稿') + NAMED(name, text));
    assert.ok(await wait(() => doc.title === masked, 3000), doc.title);
    assert.equal(doc.querySelector('[data-sf-done]'), null, 'まだ判定していない');
    hideTab(h, false);
    assert.ok(await wait(() => doc.querySelectorAll('[data-sf-done]').length === 2));
    assert.equal(doc.title, masked);
  });
}
// 裏のタブでは、見るまで判定し直さない。いちど見て「出す」と決めた投稿の題名も、設定が変わったら、いまの設定で決める
for (const [what, text, before, change] of [
  ['傘をひらいた', 'ネタバレ注意 あの人が裏切った', { settings: { level: 0, levelChosen: true } }, { settings: { level: 3, levelChosen: true } }],
  ['強さを上げた', '#FF14 の最後で、あの人が裏切った', { settings: { level: 1, levelChosen: true } }, { settings: { level: 3, levelChosen: true } }],
  ['人を登録した', 'あの人が裏切った', {}, { manualAuthors: { hikaru: true } }],
  ['投稿を隠した', 'あの人が裏切った', {}, { manualHidden: ['1003'] }],
]) {
  test(`題名: 見たあと裏に回したタブでも、${what}ら、すぐ伏せる`, async () => {
    const { settings, ...saved } = before;
    const title = `Xユーザーのひかるさん: 「${text}」 / X`;
    const h = await open({ url: 'https://x.com/hikaru/status/1003', settings, saved, html: html(title, post('1003', 'hikaru', text)) });
    const doc = h.w.document;
    await sleep(200);
    assert.equal(doc.title, title, '見ているあいだは、出ている');
    hideTab(h, true);
    await h.set(change);
    assert.ok(await wait(() => doc.title === 'ネタバレの可能性があります / X', 3000), doc.title);
    hideTab(h, false);
    assert.ok(await wait(() => doc.querySelector('article[data-sf-action="hide"]')), '見たら、投稿も隠す');
  });
}
test('題名: 裏で開いたタブでも、ふつうの投稿の題名は変えない', async () => {
  const title = 'Xユーザーのひかるさん: 「晴れ」 / X';
  const h = await open({ url: 'https://x.com/hikaru/status/1002', hidden: true, html: html(title, '') });
  h.w.document.querySelector('main').insertAdjacentHTML('beforeend', post('1002', 'hikaru', '晴れ'));
  await sleep(300);
  assert.equal(h.w.document.title, title);
});
test('題名: 自分の投稿は隠さないので、題名も変えない（引用した投稿が隠れるときは別）', async () => {
  const title = 'Xユーザーのわたしさん: 「ヴァルドの話」 / X';
  const nav = '<nav><a href="/Watashi" data-testid="AppTabBar_Profile_Link">プロフィール</a></nav>';
  const h = await open({ url: 'https://x.com/Watashi/status/1004', html: html(title, nav + post('1004', 'Watashi', 'ヴァルドの話')) });
  assert.ok(await wait(() => h.w.document.querySelector('article[data-sf-action="show"]')));
  assert.ok(await wait(() => h.w.document.title === title), h.w.document.title);
});

// X は画面を移ってから（読み込みが遅いと、何秒もあとに）題名を書き直す。それまで、題名は前の投稿のまま残っている
test('題名: 隠した投稿のページから移っても、X が書き直すまで、その投稿の文を出さない', async () => {
  const title = (n, t) => `Xユーザーの${n}さん: 「${t}」 / X`;
  const masked = 'ネタバレの可能性があります / X';
  const nav = '<nav><a href="/Watashi" data-testid="AppTabBar_Profile_Link">プロフィール</a></nav>';
  const own = post('10', 'Watashi', 'おつかれさま');
  // 断り書き・人・語のどれで隠したときも。移る先は、ホームと、自分の返信のページ（自分の投稿は、題名に語があっても伏せない）
  for (const [name, text] of [['ひかる', 'ネタバレ注意 あの人が裏切った'], ['ひかる@Tiamat', 'あの人が裏切った'], ['ひかる', 'ヴァルドが裏切った']]) {
    const body = nav + NAMED(name, text) + own;
    const h = await open({ url: 'https://x.com/hikaru/status/1003', settings: { level: 4, levelChosen: true }, html: html(title(name, text), body) });
    const doc = h.w.document;
    const move = async (to) => {
      h.w.history.pushState({}, '', to);
      doc.querySelector('main').append(doc.createElement('p')); // 画面が変わったことに気づく
      await sleep(60);
    };
    assert.ok(await wait(() => doc.title === masked), doc.title);
    for (const [to, next] of [['/home', 'ホーム / X'], ['/Watashi/status/10', title('わたし', 'おつかれさま')]]) {
      await move(to);
      assert.equal(doc.title, masked, `${text} → ${to}`);
      doc.title = title(name, text); // 上に重なる画面では、X が同じ題名をもう一度書く（伏せた題名を、書き直す前に見くらべるため）
      await sleep(60);
      assert.equal(doc.title, masked, `${text} → ${to}: 同じ題名`);
      doc.title = `(2) ${title(name, text)}`; // 移ったあとで、前の題名のまま、通知の数だけが変わることもある
      await sleep(60);
      assert.equal(doc.title, `(2) ${masked}`, `${text} → ${to}`);
      doc.title = next;
      assert.ok(await wait(() => doc.title === next), `${text} → ${to}: ${doc.title}`);
      await move('/hikaru/status/1003');
      doc.title = title(name, text);
      assert.ok(await wait(() => doc.title === masked), doc.title);
    }
    h.close();
  }
});
test('題名: 移った先で傘を閉じてひらいたとき・5 秒が終わったときも、隠した投稿の文に戻さない', async () => {
  const title = 'Xユーザーのひかるさん: 「ネタバレ注意 あの人が裏切った」 / X';
  const masked = 'ネタバレの可能性があります / X';
  const settings = { level: 4, levelChosen: true };
  const h = await open({ url: 'https://x.com/hikaru/status/1003', settings, html: html(title, post('1003', 'hikaru', 'ネタバレ注意 あの人が裏切った')) });
  const doc = h.w.document;
  const move = async (to) => {
    h.w.history.pushState({}, '', to);
    doc.querySelector('main').append(doc.createElement('p'));
    await sleep(60);
  };
  assert.ok(await wait(() => doc.title === masked), doc.title);
  await move('/home');
  await h.set({ settings: { level: 0, levelChosen: true } });
  assert.ok(await wait(() => doc.title === title), '閉じているあいだは、元の題名');
  await h.set({ settings });
  assert.ok(await wait(() => doc.title === masked), doc.title);
  // 「5 秒だけ見る」のあいだに、返信を書く画面を開いた
  await move('/hikaru/status/1003');
  [...doc.querySelectorAll('.sf-ph button')].find((b) => b.textContent === '5 秒だけ見る').click();
  assert.ok(await wait(() => doc.title === title), '見ているあいだは、元の題名');
  await move('/compose/post');
  assert.equal(doc.title, title);
  assert.ok(await wait(() => doc.title === masked), `5 秒たったあと: ${doc.title}`);
  doc.title = 'ホーム / X';
  await sleep(60);
  assert.equal(doc.title, 'ホーム / X', '次の題名は、伏せない');
});
test('題名: 投稿を開いてすぐ戻ったときは、X が題名を書き直さなくても、元の題名に戻る', async () => {
  const h = await open({ url: 'https://x.com/home', html: html('ホーム / X', post('1003', 'hikaru', 'ヴァルドが裏切った')) });
  const doc = h.w.document;
  assert.ok(await wait(() => doc.querySelector('article[data-sf-action="hide"]')));
  for (const to of ['/hikaru/status/1003', '/home']) {
    h.w.history.pushState({}, '', to);
    doc.querySelector('main').append(doc.createElement('p'));
    await sleep(60);
  }
  assert.equal(doc.title, 'ホーム / X');
});

test('画像の一覧と拡大表示: 登録した FF14 勢の画像を隠し、開くと両方出す', async () => {
  const tile = (h, id) => `<li><a href="/${h}/status/${id}/photo/1"><img src="https://pbs.twimg.com/media/${id}.jpg" alt="画像"></a></li>`;
  const h = await open({ url: 'https://x.com/hikaru/media', html: html('ひかるさんのメディア / X', `<ul>${tile('hikaru', 1)}${tile('hikaru', 2)}${tile('neko', 3)}</ul>`) });
  await h.set({ manualAuthors: { hikaru: true } });
  const doc = h.w.document;
  const shots = () => [...doc.querySelectorAll('li > a')].map((a) => a.dataset.sfShot || '-').join();
  assert.ok(await wait(() => shots() === 'hide,hide,-'), shots());
  h.w.history.pushState({}, '', '/hikaru/status/1/photo/1');
  doc.body.insertAdjacentHTML('beforeend', '<div role="dialog"><img src="https://pbs.twimg.com/media/1.jpg"></div>');
  assert.ok(await wait(() => doc.querySelector('.sf-viewer-card') && doc.querySelector('style[data-sf="viewer"]')), '拡大表示も隠して案内を出す');
  [...doc.querySelectorAll('.sf-viewer-card button')].find((b) => b.textContent === '表示する').click();
  assert.equal(doc.querySelector('.sf-viewer-card'), null);
  assert.equal(doc.querySelector('style[data-sf="viewer"]'), null);
  assert.equal(shots(), '-,hide,-', '開いた投稿の画像だけ出す');
});

test('拡大表示: 投稿の文がまだ画面にないうちに開いた画像は、文にネタバレ語があったら、もう一度隠して聞く', async () => {
  const h = await open({ url: 'https://x.com/hikaru/media', html: html('ひかる / X', '<ul><li>いちらん</li></ul>'), saved: { manualAuthors: { hikaru: true } } });
  const doc = h.w.document;
  const press = (root, label) => [...doc.querySelectorAll(`${root} button`)].find((b) => b.textContent === label).click();
  for (const [id, label] of [['1', '表示する'], ['2', '5 秒だけ見る']]) {
    h.w.history.pushState({}, '', `/hikaru/status/${id}/photo/1`);
    doc.querySelector('ul').append(doc.createElement('li'));
    assert.ok(await wait(() => doc.querySelector('.sf-viewer-card')), `${label}: 投稿者を理由に隠れている`);
    press('.sf-viewer-card', label);
    assert.equal(doc.querySelector('.sf-viewer-card'), null);
    doc.querySelector('main').insertAdjacentHTML('beforeend', post(id, 'hikaru', 'ヴァルドが裏切ってた')); // 横の欄に、投稿が描かれた
    assert.ok(await wait(() => doc.querySelector('.sf-viewer-card') && doc.querySelector('style[data-sf="viewer"]'), 2000), `${label}: 画像も隠し直す`);
    const art = [...doc.querySelectorAll('article')].at(-1);
    assert.deepEqual([art.dataset.sfAction, art.querySelector('.sf-ph-reason').textContent], ['hide', 'ネタバレ語が入っています']);
    press('.sf-viewer-card', '表示する'); // 理由を見て開いたら、もう聞かない
    await sleep(100);
    assert.deepEqual([art.dataset.sfAction, doc.querySelector('.sf-viewer-card')], ['show', null]);
  }
});

test('拡大表示: 画像の一覧から開いた投稿にも、横の欄に描かれたら、投稿から開いたときと同じ帯（隠す・直すボタン）を出す', async () => {
  const saved = { manualAuthors: { hikaru: true }, manualHidden: ['2'] };
  for (const [id, handle, want] of [['1', 'hikaru', '隠す,この人は隠さない（自分だけ）'], ['2', 'neko', '隠す,もう隠さない']]) {
    const h = await open({ url: `https://x.com/${handle}/media`, html: html('メディア / X', '<ul><li>いちらん</li></ul>'), saved });
    const doc = h.w.document;
    h.w.history.pushState({}, '', `/${handle}/status/${id}/photo/1`);
    doc.querySelector('ul').append(doc.createElement('li'));
    assert.ok(await wait(() => doc.querySelector('.sf-viewer-card')));
    [...doc.querySelectorAll('.sf-viewer-card button')].find((b) => b.textContent === '表示する').click();
    doc.querySelector('main').insertAdjacentHTML('beforeend', post(id, handle, 'おひる'));
    assert.ok(await wait(() => doc.querySelector('article .sf-revealbar'), 2000), handle);
    assert.equal([...doc.querySelectorAll('article .sf-revealbar button')].map((b) => b.textContent).join(), want);
    closeAll();
  }
});

test('拡大表示: 前に軽い理由で開いた投稿でも、案内の「表示する」は 1 回で開く。見ていない理由は、文が届いてから聞き直す', async () => {
  const pic = (id, text) => post(id, 'neko', text).replace('<div role="group">', '<div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/a.jpg" alt="画像"></div><div role="group">');
  const settings = { level: 5, levelChosen: true };
  for (const openedBefore of [true, false]) {
    const h = await open({ settings, html: html('ホーム / X', pic('1', '朝の空…')) });
    const doc = h.w.document;
    const press = (root, label) => [...doc.querySelectorAll(`${root} button`)].find((b) => b.textContent === label).click();
    const side = () => [...doc.querySelectorAll('article')].at(-1);
    const why = () => side().querySelector('.sf-ph-reason').textContent;
    const full = async () => {
      doc.body.insertAdjacentHTML('beforeend', `<div role="dialog">${pic('1', '朝の空と、ヴァルドの話')}</div>`); // 横の欄に出る全文
      await sleep(150);
    };
    if (openedBefore) press('article', '表示する'); // タイムラインで「すべての画像を隠す設定です」を見て開いた
    h.w.history.pushState({}, '', '/neko/status/1/photo/1');
    if (openedBefore) await full();
    else {
      doc.body.append(doc.createElement('i')); // 案内は、すべての画像を隠す設定を理由に出る
      assert.ok(await wait(() => doc.querySelector('.sf-viewer-card')));
      press('.sf-viewer-card', '表示する');
      await sleep(100);
      assert.equal(doc.querySelector('.sf-viewer-card'), null);
      await full();
    }
    assert.deepEqual([side().dataset.sfAction, why()], ['hide', 'ネタバレ語が入っています'], `前に開いた: ${openedBefore}`);
    press('.sf-viewer-card', '表示する');
    await sleep(150);
    assert.deepEqual([side().dataset.sfAction, doc.querySelector('.sf-viewer-card')], ['show', null], '1 回で開く');
    assert.match(side().querySelector('.sf-revealbar').textContent, /この語を外す/, '帯は、案内で見た理由');
    closeAll();
  }
});

test('リポストした人を FF14 勢に登録すると、もう出ている投稿もすぐ隠す', async () => {
  const h = await open({
    html: html('ホーム / X', post('1', 'neko', '猫').replace('<div data-testid="User-Name">', '<a href="/ff_fan"><span data-testid="socialContext">ふぁん さんがリポストしました</span></a><div data-testid="User-Name">') + post('2', 'inu', '犬')),
  });
  const state = () => [...h.w.document.querySelectorAll('article')].map((a) => a.dataset.sfAction).join();
  assert.ok(await wait(() => state() === 'show,show'), state());
  await h.set({ manualAuthors: { ff_fan: true } });
  assert.ok(await wait(() => state() === 'hide,show'), state());
});

test('投稿の外の見張りが失敗しても、投稿の判定は止まらない（投稿が消えたままにならない）', async () => {
  const h = await open({ html: html('ホーム / X', post('1', 'neko', '晴れ')) });
  const real = h.w.SF.matchWords;
  h.w.SF.matchWords = (t, ...a) => {
    if (t.includes('BOOM')) throw new Error('だめ');
    return real(t, ...a);
  };
  h.w.document.querySelector('main').insertAdjacentHTML('beforeend', `<div dir="auto">BOOM</div>${post('2', 'inu', '雨')}`);
  assert.ok(await wait(() => h.w.document.querySelectorAll('article[data-sf-action="show"]').length === 2));
});

test('更新: 動いている版があれば二重に始めない。止まった版は片付けて、新しい版に交代する', async () => {
  const h = await open({ html: html('ホーム / X', `<div id="tl">${post('1', 'neko', 'ヴァルドの話')}</div><div dir="auto" id="a">ヴァルド速報</div>`) });
  const doc = h.w.document;
  const now = () => `${doc.querySelectorAll('.sf-ph').length},${doc.querySelectorAll('.sf-stray').length},${doc.querySelectorAll('.sf-menu-btn').length}`;
  const add = (id) => doc.querySelector('#tl').insertAdjacentHTML('beforeend', post(id, 'inu', 'ヴァルドふたたび'));
  assert.ok(await wait(() => now().startsWith('1,1')), now());
  h.inject(); // 同じ版がもう一度入った
  add('2');
  assert.ok(await wait(() => now().startsWith('2,1')), now());
  await sleep(200);
  assert.ok(now().startsWith('2,1'), `二重に隠さない: ${now()}`);
  h.w.chrome.runtime.id = undefined; // 拡張機能が更新され、前の版は chrome.* が使えなくなった
  h.inject();
  h.w.chrome.runtime.id = 'test';
  assert.ok(await wait(() => now().startsWith('2,1')), now());
  add('3');
  assert.ok(await wait(() => now().startsWith('3,1')), now());
  await h.set({ settings: { level: 0, levelChosen: true } });
  assert.ok(await wait(() => !doc.querySelector('.sf-ph, .sf-stray, [data-sf-action="hide"]')), '新しい版がオフを受け取る');
});
